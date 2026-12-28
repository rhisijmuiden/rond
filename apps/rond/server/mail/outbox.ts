import { mailError, mailFailure, type MailConnection, type MailMessage, type Platform } from "@rond/platform";
import type { FastifyInstance } from "fastify";
import { Mailbox } from "../mailbox/state.js";
import { mailAddress } from "../people.js";
import { renderProjectMail } from "./project-mail.js";
import { renderProposalMail } from "./proposal-mail.js";
import { renderMail, type MailKind } from "./render.js";

/** Minutes from one attempt to the next. After the last one the mail is dropped: almost three days, so a weekend is not too long. */
const RETRY_AFTER = [1, 5, 15, 60, 6 * 60, 12 * 60, 24 * 60, 24 * 60];
/** After an old backup was put back, or when Rond was off for days: nobody needs that mail any more. */
const TOO_LATE_MINUTES = 3 * 24 * 60;
/** So ten subtasks for one person are one mail, and what is taken back at once is none. */
const LATER_MINUTES = 5;
const CHECK_EVERY_MS = 30_000;
/** A mail server can take minutes before it says that it has the mail. Hanging up earlier means sending it twice. */
const MAIL_TIMEOUT_MS = 5 * 60_000;

/** An answer to a mail about a project, an idea or a plan finds no ticket with this, so it waits for an administrator. Without it, the answer would become a new ticket. */
const NO_TICKET = 0;
/** What can go at once after an outage. What waits for more to tell and was not tried yet still does. */
const CAN_GO = "(kind NOT IN ('project', 'proposal') OR attempts > 0)";

/** Which mail, and who gets it. */
export type Notice = [kind: MailKind, userIds: (number | null)[]];

interface Row {
  id: number;
  uid: string;
  user_id: number;
  attempts: number;
}
interface TicketMail extends Row {
  kind: MailKind;
  ticket_id: number;
  message_id: number | null;
  project_id: null;
  proposal_id: null;
}
/** A mail that waits a while, and is made when it goes. One for each person about the same thing. */
interface LaterMail extends Row {
  kind: Later;
  ticket_id: null;
  message_id: null;
  project_id: number | null;
  proposal_id: number | null;
}
type Later = "project" | "proposal";
type AnyMail = TicketMail | LaterMail;
const isLater = (row: AnyMail): row is LaterMail => row.kind === "project" || row.kind === "proposal";

/** Mail that still has to go out. Requests only add rows here; sending happens in the background, one at a time. */
export class Outbox {
  private sending: Promise<void> | null = null;
  private closed = false;
  /** The mail that is on its way now: its text is made already. */
  private busyWith: number | null = null;
  /** Why it went wrong the last time. */
  private error: string | null = null;
  /** How often there was no contact with the mail server since the last mail that went out. */
  private missed = 0;
  /** The mail server was away for so long that a mail was given up, and none went out since. */
  private gaveUp = false;
  private mailbox: Mailbox;
  constructor(private platform: Platform, private now: () => number = Date.now) {
    this.mailbox = new Mailbox(platform);
  }

  private get db() {
    return this.platform.ctx.db;
  }

  /**
   * Adds the mail about one change. Call it in the transaction of that change. Everybody gets one mail at most, the first
   * in `notices`; whoever did it (`actorId`) gets none. `messageId` is what the mail is about; without it, the report.
   */
  add(ticketId: number, messageId: number | null, actorId: number | null, ...notices: Notice[]) {
    if (!this.platform.mail.isEnabled) return;
    const had = new Set([null, actorId]);
    for (const [kind, userIds] of notices) {
      for (const id of userIds) {
        if (had.has(id)) continue;
        had.add(id);
        const user = this.db.prepare("SELECT email, username FROM users WHERE id = ?").get(id) as { email: string | null; username: string } | undefined;
        if (!user || !mailAddress(user)) continue;
        this.db.prepare("INSERT INTO mail_outbox (kind, user_id, ticket_id, message_id, next_at) VALUES (?, ?, ?, ?, ?)").run(kind, id, ticketId, messageId, this.time());
      }
    }
    setImmediate(() => this.wake()).unref(); // after the transaction
  }

  /**
   * Somebody else put this person on a project or gave them a subtask, or decided about their idea or plan. While a mail
   * about it waits, that one tells this too. `since`: what happened from then on is what a mail about a project tells.
   */
  addLater(kind: "project", id: number, userId: number, since: string): void;
  addLater(kind: "proposal", id: number, userId: number): void;
  addLater(kind: Later, id: number, userId: number, since: string | null = null) {
    if (!this.platform.mail.isEnabled) return;
    const user = this.db.prepare("SELECT email, username FROM users WHERE id = ?").get(userId) as { email: string | null; username: string } | undefined;
    if (!user || !mailAddress(user)) return;
    if (this.db.prepare(`SELECT 1 FROM mail_outbox WHERE ${kind}_id = ? AND user_id = ? AND id IS NOT ?`).get(id, userId, this.busyWith)) return;
    this.db.prepare(`INSERT INTO mail_outbox (kind, user_id, ${kind}_id, since, next_at) VALUES (?, ?, ?, ?, ?)`).run(kind, userId, id, since, this.time(LATER_MINUTES));
  }

  private time(minutesFromNow = 0) {
    return new Date(this.now() + minutesFromNow * 60_000).toISOString();
  }

  private wake() {
    if (!this.sending) this.run().catch((err) => this.platform.ctx.log.error({ err }, "sending mail failed"));
  }

  /** After a repair. The next attempt can be a day away, so what waits starts again. */
  private retry() {
    this.gaveUp = false;
    this.db.prepare(`UPDATE mail_outbox SET attempts = 0, next_at = ? WHERE ${CAN_GO}`).run(this.time());
    this.wake();
  }

  /**
   * For administrators, who hear nothing else about it. Not before one was tried twice: once can be a hiccup. When nothing
   * waits any more because it was all given up, the error stays.
   */
  waiting() {
    const { n } = this.db.prepare("SELECT iif(MAX(attempts) >= 2, COUNT(*), 0) AS n FROM mail_outbox").get() as { n: number };
    return { waiting: n, error: n > 0 || this.gaveUp ? this.error : null };
  }

  /** Sends everything that is due. While that is going on already, it waits for the same. */
  run() {
    return (this.sending ??= this.sendAll().finally(() => (this.sending = null)));
  }

  private async sendAll() {
    const { mail, ctx } = this.platform;
    const late = this.db.prepare("DELETE FROM mail_outbox WHERE next_at < ?").run(this.time(-TOO_LATE_MINUTES));
    if (late.changes) ctx.log.info({ mails: Number(late.changes) }, "mail from days ago dropped");

    let connection: MailConnection | undefined;
    const send = async (message: MailMessage) => {
      if (connection?.outdated) {
        connection.close();
        connection = undefined;
      }
      return (connection ??= await mail.open(MAIL_TIMEOUT_MS)).send(message);
    };
    try {
      let failures = 0;
      while (!this.closed) {
        // Can be turned off halfway. Nobody wants these any more when it is turned on again, maybe weeks later.
        if (!mail.isEnabled) {
          this.gaveUp = false;
          const { changes } = this.db.prepare("DELETE FROM mail_outbox").run();
          if (changes) ctx.log.warn({ mails: Number(changes) }, "mail is off: what was waiting is dropped");
        }
        const row = this.next();
        if (!row) break;
        this.busyWith = row.id;
        const sent = await this.deliver(row, send);
        this.busyWith = null;
        failures = sent === null ? failures + 1 : 0;
        // Once can be this one mail. Twice in a row is the mail server: do not let all the others find that out one by one.
        if (failures >= 2) {
          const { changes } = this.db.prepare("UPDATE mail_outbox SET next_at = ? WHERE next_at <= ?").run(this.time(1), this.time());
          if (changes) ctx.log.info({ mails: Number(changes) }, "no contact with the mail server, the other mail waits a minute");
        }
        if (sent === null) this.missed++;
        if (!sent) continue;
        // It was away and is back. For what waited meanwhile, the next attempt can be hours away.
        if (this.missed >= 2) this.db.prepare(`UPDATE mail_outbox SET next_at = ? WHERE ${CAN_GO}`).run(this.time());
        this.missed = 0;
        this.gaveUp = false;
      }
    } finally {
      this.busyWith = null;
      connection?.close();
    }
  }

  /**
   * What was tried least goes first, so a mail that fails every time is never in the way of the others. But first the ones
   * before which nothing about the same ticket waits for the same person: "your report is done" comes after the answer.
   */
  private next() {
    return this.db
      .prepare(
        `SELECT * FROM mail_outbox o WHERE next_at <= ?
           ORDER BY EXISTS (SELECT 1 FROM mail_outbox e WHERE e.user_id = o.user_id AND e.ticket_id = o.ticket_id AND e.id < o.id), attempts, id LIMIT 1`,
      )
      .get(this.time()) as AnyMail | undefined;
  }

  /** While such a mail was on its way a second one can have been added. When the first failed after all, one mail tells it all. */
  private together(row: LaterMail) {
    const same = `${row.kind}_id = ? AND user_id = ?`;
    const about = row.kind === "project" ? row.project_id : row.proposal_id;
    const { since } = this.db.prepare(`SELECT MIN(since) AS since FROM mail_outbox WHERE ${same}`).get(about, row.user_id) as { since: string | null };
    this.db.transaction(() => {
      this.db.prepare(`DELETE FROM mail_outbox WHERE ${same} AND id != ?`).run(about, row.user_id, row.id);
      this.db.prepare("UPDATE mail_outbox SET since = ? WHERE id = ?").run(since, row.id);
    });
    return since;
  }

  private drop(row: Row) {
    this.db.prepare("DELETE FROM mail_outbox WHERE id = ?").run(row.id);
  }

  /** One attempt for one mail. Gives whether it went out, or null when there was no contact with the mail server. */
  private async deliver(row: AnyMail, send: (message: MailMessage) => Promise<unknown>): Promise<boolean | null> {
    const { log } = this.platform.ctx;
    // The attempt is written down first. When that is not possible (a full disk) nothing is sent, and when Rond stops
    // halfway the attempt still counts. Otherwise the same mail could go out again and again.
    const wait = RETRY_AFTER[row.attempts];
    const nextAt = wait && this.time(wait);
    const since = isLater(row) ? this.together(row) : null;
    if (nextAt) this.db.prepare("UPDATE mail_outbox SET attempts = attempts + 1, next_at = ? WHERE id = ?").run(nextAt, row.id);
    else this.drop(row);
    let mail: MailMessage | undefined;
    let refused: string | null = null;
    try {
      const publicUrl = this.platform.publicUrl();
      const made = !isLater(row)
        ? renderMail(this.db, row.kind, { userId: row.user_id, ticketId: row.ticket_id, messageId: row.message_id }, publicUrl, this.mailbox.forMail())
        : row.kind === "project"
          ? renderProjectMail(this.db, { userId: row.user_id, projectId: row.project_id!, since: since! }, publicUrl)
          : renderProposalMail(this.db, { userId: row.user_id, proposalId: row.proposal_id! }, publicUrl);
      mail = made?.message;
      if (made && mail) {
        // Before it goes: an answer can be there within a second. Also while nobody reads the answers, because somebody can turn that on tomorrow.
        this.db.prepare("INSERT OR REPLACE INTO mail_sent (uid, user_id, ticket_id, answer, sent_at) VALUES (?, ?, ?, ?, ?)").run(row.uid, row.user_id, row.ticket_id ?? NO_TICKET, made.answer, this.time());
        // No holiday reply, please. The second one is for Exchange, and the only one that is left after Microsoft Graph. Not
        // `All`: then nobody hears that a mail did not arrive either.
        await send({ ...mail, id: row.uid, headers: { "Auto-Submitted": mail.inReplyTo ? "auto-replied" : "auto-generated", "X-Auto-Response-Suppress": "OOF, AutoReply" } });
      }
    } catch (err) {
      const failure = mailFailure(err);
      const about = { err, kind: row.kind, ticket: row.ticket_id, project: row.project_id, proposal: row.proposal_id, user: row.user_id };
      if (failure !== "address") {
        this.error = mailError(err as Error);
        if (nextAt) log.info({ ...about, nextAt }, "mail not sent, there will be another attempt");
        else log.warn(about, "mail not sent and dropped after the last attempt");
        if (!nextAt && failure === "server") this.gaveUp = true;
        return failure === "server" ? null : false;
      }
      log.warn(about, "mail dropped: the mail server does not accept this address");
      refused = mail!.to as string;
    }
    // For the page with the accounts, and for whoever asks this person something.
    if (mail) this.db.prepare("UPDATE users SET mail_refused = ? WHERE id = ? AND mail_refused IS NOT ?").run(refused, row.user_id, refused);
    this.drop(row);
    return !!mail && !refused;
  }

  start(server: FastifyInstance) {
    if (this.waiting().waiting) this.missed = 2; // nobody knows any more why that waits
    this.wake(); // what was still waiting when Rond stopped
    this.platform.mail.onRepaired(() => this.retry());
    server.get("/api/settings/mail/waiting", async () => this.waiting()); // the platform lets only administrators in under /api/settings
    const timer = setInterval(() => this.wake(), CHECK_EVERY_MS).unref();
    // Stopping: no next mail, also while a request is still busy. The one that is on its way may finish, or it goes out twice.
    server.addHook("preClose", async () => {
      this.closed = true;
      clearInterval(timer);
    });
    server.addHook("onClose", async () => {
      await this.sending?.catch(() => undefined);
    });
  }
}

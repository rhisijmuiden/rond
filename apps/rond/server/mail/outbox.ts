import { mailFailure, type MailConnection, type MailMessage, type Platform } from "@rond/platform";
import type { FastifyInstance } from "fastify";
import { mailAddress } from "../people.js";
import { renderMail, type MailKind } from "./render.js";

/** Minutes until each next attempt. After the last one the mail is dropped. */
const RETRY_AFTER = [1, 5, 15, 60, 6 * 60];
const CHECK_EVERY_MS = 30_000;

interface Row {
  id: number;
  kind: MailKind;
  user_id: number;
  ticket_id: number;
  message_id: number | null;
  attempts: number;
}

/** Mail that still has to go out. Requests only add rows here; sending happens in the background, one at a time. */
export class Outbox {
  private running = false;
  private closed = false;
  constructor(private platform: Platform, private now: () => number = Date.now) {}

  private get db() {
    return this.platform.ctx.db;
  }

  /**
   * Adds the mail about one change. Call it in the transaction of that change. Everybody gets one mail at most, the first
   * in `lists`; whoever did it (`actorId`) gets none. `messageId` is what the mail is about; without it, the report.
   */
  add(ticketId: number, messageId: number | null, actorId: number | null, ...lists: [MailKind, (number | null)[]][]) {
    if (!this.platform.mail.isEnabled) return;
    const had = new Set([null, actorId]);
    for (const [kind, userIds] of lists) {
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

  private time(minutesFromNow = 0) {
    return new Date(this.now() + minutesFromNow * 60_000).toISOString();
  }

  private wake() {
    this.run().catch((err) => this.platform.ctx.log.error({ err }, "sending mail failed"));
  }

  /** Sends everything that is due, over one connection. */
  async run() {
    if (this.running) return;
    this.running = true;
    const { mail, ctx } = this.platform;
    let connection: MailConnection | undefined;
    const send = async (message: MailMessage) => (connection ??= await mail.open()).send(message);
    try {
      // Turned off: nobody wants these any more when it is turned on again, maybe weeks later.
      if (!mail.isEnabled) this.db.prepare("DELETE FROM mail_outbox").run();
      let failures = 0;
      while (!this.closed) {
        const row = this.next();
        if (!row) break;
        failures = (await this.deliver(row, send)) ? 0 : failures + 1;
        // Once can be this one mail. Twice in a row is the mail server: do not let all the others find that out one by one.
        if (failures >= 2) {
          const { changes } = this.db.prepare("UPDATE mail_outbox SET next_at = ? WHERE next_at <= ?").run(this.time(1), this.time());
          if (changes) ctx.log.info({ mails: Number(changes) }, "no contact with the mail server, the other mail waits a minute");
        }
      }
    } finally {
      connection?.close();
      this.running = false;
    }
  }

  /** What was tried least goes first, so a mail that fails every time is never in the way of the others. */
  private next() {
    return this.db.prepare("SELECT id, kind, user_id, ticket_id, message_id, attempts FROM mail_outbox WHERE next_at <= ? ORDER BY attempts, id LIMIT 1").get(this.time()) as Row | undefined;
  }

  /** Sends one mail or plans the next attempt. False when there was no contact with the mail server. */
  private async deliver(row: Row, send: (message: MailMessage) => Promise<unknown>): Promise<boolean> {
    const { log } = this.platform.ctx;
    let failure: ReturnType<typeof mailFailure> | null = null;
    try {
      const mail = renderMail(this.db, row.kind, { userId: row.user_id, ticketId: row.ticket_id, messageId: row.message_id }, this.platform.publicUrl());
      if (mail) await send({ ...mail, headers: { "Auto-Submitted": "auto-generated" } });
    } catch (err) {
      failure = mailFailure(err);
      const wait = RETRY_AFTER[row.attempts];
      const about = { err, kind: row.kind, ticket: row.ticket_id, user: row.user_id };
      if (failure === "address") log.warn(about, "mail dropped: the mail server does not accept this address");
      else if (wait === undefined) log.warn(about, "mail not sent and dropped after the last attempt");
      else {
        log.info(about, `mail not sent, next attempt in ${wait} minutes`);
        this.db.prepare("UPDATE mail_outbox SET attempts = attempts + 1, next_at = ? WHERE id = ?").run(this.time(wait), row.id);
        return failure !== "server";
      }
    }
    this.db.prepare("DELETE FROM mail_outbox WHERE id = ?").run(row.id);
    return failure !== "server";
  }

  start(server: FastifyInstance) {
    this.wake(); // what was still waiting when Rond stopped
    const timer = setInterval(() => this.wake(), CHECK_EVERY_MS).unref();
    server.addHook("onClose", async () => {
      this.closed = true;
      clearInterval(timer);
    });
  }
}

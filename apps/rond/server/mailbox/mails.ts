// Every mail that Rond saw in the mailbox, and every mail that it sent: the tables mail_in and mail_sent.
import { HttpError, isStaff, oneLine, parseRoles, type GraphMessage, type ListedMail, type Platform } from "@rond/platform";
import { clean } from "../input.js";
import { peopleById, type Person } from "../people.js";
import { plainAddress } from "./place.js";
import { at, type Mailbox } from "./state.js";
import { isExchange, isStranger, type CheckReason, type World } from "./take.js";
import { MOST_TEXT } from "./words.js";

const DAYS_ON_THE_LIST = 30;
const PILE = { check: 100, other: 50 };
const MOST_SHOWN = 2000;
/** What can be on the page. `check` waits for somebody, `other` only stands there. */
const IN_CHECK = "state = 'waiting'";
const IN_OTHER = "state = 'quiet' AND reason IN ('outside', 'automatic')";

export interface MailRow {
  id: number;
  graph_id: string;
  message_id: string | null;
  sent_at: string | null;
  received_at: string;
  /** An address in small letters, or what Exchange calls somebody inside. */
  sender: string | null;
  state: "new" | "ticket" | "answer" | "waiting" | "quiet" | "gone";
  reason: string | null;
  tries: number;
  next_try_at: string | null;
  sender_name: string | null;
  subject: string | null;
  text: string | null;
}
interface End {
  state: Exclude<MailRow["state"], "new">;
  reason?: string;
  ticketId?: number;
  text?: string;
  detail?: string;
}
interface MailInPile {
  id: number;
  reason: CheckReason | "outside" | "automatic";
  sender: { address: string | null; name: string | null; person: Person | null };
  subject: string;
  receivedAt: string;
  text: string | null;
  ticket: { id: number; title: string } | null;
  detail: string | null;
}

const senderOf = ({ from }: ListedMail) => plainAddress(from?.emailAddress?.address) ?? from?.emailAddress?.address?.slice(0, 1000) ?? null;
const uidOf = (messageId: string) => /^<([0-9a-f]{32})@/.exec(messageId)?.[1];

export class Mails {
  constructor(private platform: Platform, private mailbox: Mailbox) {}

  private get db() {
    return this.platform.ctx.db;
  }

  /** Only that it is there: from here on it cannot be forgotten. What a stranger sent is finished with this. Gives whether it is news. */
  writeDown(mail: ListedMail) {
    // The same fifty come by every minute: those need no write, and no number.
    if (this.db.prepare("SELECT 1 FROM mail_in WHERE graph_id = ? AND state != 'gone'").get(mail.id)) return false;
    const sender = senderOf(mail);
    const stranger = isStranger(sender, this.mailbox.domains);
    this.db
      .prepare(
        `INSERT INTO mail_in (graph_id, message_id, sent_at, received_at, sender, sender_name, subject, state, reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (graph_id) DO UPDATE SET state = excluded.state, reason = excluded.reason, sender = excluded.sender, sender_name = excluded.sender_name,
           subject = excluded.subject, tries = 0, next_try_at = NULL`,
      )
      .run(
        mail.id,
        mail.internetMessageId ?? null,
        mail.sentDateTime ?? null,
        mail.receivedDateTime ?? at(),
        sender,
        oneLine(mail.from?.emailAddress?.name ?? "").slice(0, 200) || null,
        oneLine(mail.subject ?? "").slice(0, 1000),
        stranger ? "quiet" : "new",
        stranger ? "outside" : null,
      );
    return true;
  }

  /** The oldest that is due. No attempt is ever more than an hour away, unless somebody set the clock. */
  next() {
    return this.db.prepare("SELECT * FROM mail_in WHERE state = 'new' AND (next_try_at IS NULL OR next_try_at <= ? OR next_try_at > ?) ORDER BY received_at, id LIMIT 1").get(at(), at(60)) as MailRow | undefined;
  }
  attempt(id: number, tries: number, nextTryAt: string | null) {
    this.db.prepare("UPDATE mail_in SET tries = ?, next_try_at = ? WHERE id = ?").run(tries, nextTryAt, id);
  }

  /** One that is on the page. */
  onPage(id: number) {
    const row = this.db.prepare(`SELECT *, ${IN_CHECK} OR ${IN_OTHER} AS waits FROM mail_in WHERE id = ?`).get(id) as (MailRow & { waits: number }) | undefined;
    if (!row) throw new HttpError(404, "not_found");
    if (!row.waits) throw new HttpError(409, "mail_done");
    return row;
  }

  /**
   * What became of it. Exactly one row has to change, or somebody else was first: then whatever is in the same transaction does
   * not happen either. The words only stay while it is on the page, and the sender also to recognise a second copy.
   */
  end({ id }: MailRow, { state, reason, ticketId, text, detail }: End) {
    const stays = state === "waiting" || reason === "outside" || reason === "automatic";
    const { changes } = this.db
      .prepare(
        `UPDATE mail_in SET state = :state, reason = :reason, ticket_id = :ticketId, text = :text, detail = :detail,
             sender = iif(:known, sender, NULL), sender_name = iif(:stays, sender_name, NULL), subject = iif(:stays, subject, NULL)
           WHERE id = :id AND (state = 'new' OR ${IN_CHECK} OR ${IN_OTHER})`,
      )
      .run({
        id,
        state,
        reason: reason ?? null,
        ticketId: ticketId ?? null,
        text: text === undefined ? null : clean(text).slice(0, MOST_TEXT),
        detail: detail || null,
        stays: Number(stays),
        known: Number(stays || state === "ticket" || state === "answer"),
      });
    if (Number(changes) !== 1) throw new HttpError(409, "mail_done");
  }
  /** Other copies of a mail that became something have nothing left to wait for. */
  endCopies({ id, message_id, sent_at, sender }: MailRow, ticketId: number) {
    const copies = this.db
      .prepare(`SELECT * FROM mail_in WHERE message_id = ? AND sent_at IS ? AND sender IS ? AND id != ? AND ${IN_CHECK}`)
      .all(message_id, sent_at, sender, id) as unknown as MailRow[];
    for (const copy of copies) this.end(copy, { state: "quiet", reason: "again", ticketId });
  }
  /** Somebody looked at these and nothing has to happen. Another administrator can have been first. */
  notNeeded(ids: number[]) {
    const rows = this.db.prepare(`SELECT * FROM mail_in WHERE id IN (SELECT value FROM json_each(?)) AND (${IN_CHECK} OR ${IN_OTHER})`).all(JSON.stringify(ids)) as unknown as MailRow[];
    for (const row of rows) this.end(row, { state: "quiet", reason: "notNeeded" });
  }

  /** Once an hour, also when reading is off: nobody needs these words any more. The row itself stays for good. It counts from when Rond took the mail up, because it can have been away for weeks. */
  cleanUp() {
    this.db
      .prepare("UPDATE mail_in SET state = 'quiet', reason = NULL, sender = NULL, sender_name = NULL, subject = NULL, text = NULL, detail = NULL WHERE state IN ('waiting', 'quiet') AND COALESCE(next_try_at, received_at) < ? AND (state = 'waiting' OR reason IS NOT NULL)")
      .run(at(-DAYS_ON_THE_LIST * 24 * 60));
    // An address that is nobody's any more: that account was deleted.
    this.db
      .prepare("UPDATE mail_in SET sender = NULL WHERE state IN ('ticket', 'answer') AND sender NOT IN (SELECT lower(username) FROM users UNION SELECT lower(email) FROM users WHERE email IS NOT NULL)")
      .run();
  }

  get waiting() {
    return (this.db.prepare(`SELECT COUNT(*) AS n FROM mail_in WHERE ${IN_CHECK}`).get() as { n: number }).n;
  }
  /** For the page. */
  overview() {
    const { other } = this.db.prepare(`SELECT COUNT(*) AS other FROM mail_in WHERE ${IN_OTHER}`).get() as { other: number };
    const last = this.db
      .prepare(
        `SELECT m.received_at AS at, iif(m.state = 'waiting', NULL, t.id) AS ticketId FROM mail_in m LEFT JOIN tickets t ON t.id = m.ticket_id
           WHERE m.state IN ('ticket', 'answer') OR (m.state = 'waiting' AND m.reason NOT IN ('unsure', 'bounce', 'unreadable')) ORDER BY m.received_at DESC, m.id DESC LIMIT 1`,
      )
      .get() as { at: string; ticketId: number | null } | undefined;
    // Four different people cannot all have it wrong: then Microsoft changed something, or a filter came in between.
    const { unsure } = this.db
      .prepare(
        `SELECT COUNT(*) = 4 AND MIN(reason IS 'unsure') AND COUNT(DISTINCT sender) = 4 AS unsure
           FROM (SELECT sender, reason FROM mail_in WHERE state IN ('ticket', 'answer', 'waiting') ORDER BY received_at DESC, id DESC LIMIT 4)`,
      )
      .get() as { unsure: number };
    return { check: this.waiting, other, lastMail: last ? { ...last } : null, allUnsure: unsure === 1 };
  }

  piles(): { check: MailInPile[]; other: MailInPile[] } {
    const pile = (where: string, most: number) => {
      const rows = this.db
        .prepare(`SELECT m.*, t.title AS title FROM (SELECT * FROM mail_in WHERE ${where} ORDER BY received_at DESC, id DESC LIMIT ${most}) m LEFT JOIN tickets t ON t.id = m.ticket_id ORDER BY m.received_at DESC, m.id DESC`)
        .all() as unknown as (MailRow & { ticket_id: number | null; title: string | null; detail: string | null })[];
      const ids = rows.map((row) => this.whoHas(row.sender)?.id);
      const person = peopleById(this.db, ids);
      return rows.map((row, i) => ({
        id: row.id,
        reason: row.reason as MailInPile["reason"],
        sender: { address: row.sender, name: row.sender_name, person: person(ids[i]) },
        subject: row.subject ?? "",
        receivedAt: row.received_at,
        text: row.text === null ? null : row.text.slice(0, MOST_SHOWN),
        ticket: row.title === null ? null : { id: row.ticket_id!, title: row.title },
        detail: row.detail,
      }));
    };
    return { check: pile(IN_CHECK, PILE.check), other: pile(IN_OTHER, PILE.other) };
  }

  /** The account with this address. `id` null: nobody has it, and Rond may make one. Null: Rond cannot tell whose it is, or nobody ever has it. */
  whoHas(address: string | null) {
    return address === null || isExchange(address) ? null : this.platform.sso.whoHas(address);
  }

  /** What `decide` asks about this mail. */
  world(row: MailRow): World {
    const { db } = this;
    const { choice, domains } = this.mailbox;
    const addresses = [choice.mailbox!, ...choice.own];
    const ourDomain = `@${choice.mailbox!.split("@")[1]}>`;
    return {
      domains,
      mailbox: addresses,
      names: [this.platform.mail.getConfig().fromName, ...addresses],
      sent: (id) => db.prepare("SELECT ticket_id AS ticketId, user_id AS userId, answer FROM mail_sent WHERE uid = ?").get(uidOf(id) ?? "") as ReturnType<World["sent"]>,
      // The first with this id: a sender can use the id of somebody else's mail again.
      received: (id) => db.prepare("SELECT ticket_id AS ticketId FROM mail_in WHERE message_id = ? AND state IN ('ticket', 'answer') ORDER BY received_at, id LIMIT 1").get(id) as { ticketId: number } | undefined,
      ours: (id) => uidOf(id) !== undefined && id.toLowerCase().endsWith(ourDomain),
      ticket: (id) => {
        const found = db.prepare("SELECT t.id, t.title, t.reporter_id AS reporterId, u.email, u.username FROM tickets t LEFT JOIN users u ON u.id = t.reporter_id WHERE t.id = ?").get(id) as
          | { id: number; title: string; reporterId: number | null; email: string | null; username: string | null }
          | undefined;
        return found && { id: found.id, title: found.title, reporterId: found.reporterId, reporterAddress: plainAddress(found.email) ?? plainAddress(found.username) };
      },
      twin: (mail: GraphMessage) =>
        (
          db.prepare("SELECT ticket_id AS id FROM mail_in WHERE message_id = ? AND sent_at IS ? AND sender IS ? AND state IN ('ticket', 'answer') LIMIT 1").get(mail.internetMessageId ?? null, mail.sentDateTime ?? null, senderOf(mail)) as
            | { id: number }
            | undefined
        )?.id,
      comesFirst: (id) => !!db.prepare("SELECT 1 FROM mail_in WHERE message_id = ? AND state = 'new' AND received_at < ?").get(id, row.received_at),
      person: (address) => {
        const who = this.whoHas(address);
        if (!who) return null;
        const { roles } = (db.prepare("SELECT roles FROM users WHERE id = ?").get(who.id) as { roles: string } | undefined) ?? { roles: "[]" };
        return { id: who.id, staff: isStaff({ roles: parseRoles(roles) }), address };
      },
    };
  }
}

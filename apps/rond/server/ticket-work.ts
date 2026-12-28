import { HttpError, type Db } from "@rond/platform";
import type { AttachmentStore } from "./attachments.js";
import type { Notice, Outbox } from "./mail/outbox.js";
import { AGAIN_MINUTES, minutesAgo, now } from "./moments.js";
import { candidates, staffIds } from "./people.js";
import { mustBeInUse } from "./software/names.js";
import type { Status } from "./ticket-rules.js";
import { findTicket, helperIds, type EventType, type Message, type StoredEvent, type StoredMail, type TicketRow } from "./ticket-view.js";

const MAX_REPORTS_PER_HOUR = 20;
/** Replies, closing and reopening, over all tickets of someone without a role: every one of them mails people. */
const MAX_MESSAGES_PER_HOUR = 60;
/** How staff divide the work is not something the reporter hears about. */
const INTERNAL_EVENTS: EventType[] = ["help", "helpEnded", "urgent"];

interface Report {
  categoryId: number;
  /** What it is about, when somebody said so. */
  softwareId?: number | null;
  title: string;
  body: string;
  attachmentIds: string[];
  /** It came by mail. Two mails are never the same: a second copy of one is recognised before this. */
  mail?: StoredMail;
}
/** What somebody says while closing a ticket or opening it again. */
interface Words {
  body?: string;
  attachmentIds: string[];
}

/**
 * Everything that can happen to a ticket, each with its line in the history and its mail. Always call it in a transaction.
 * Whether this person may do it is decided before that, in ticket-rules.ts. `byId` null: Rond does it itself.
 */
export class TicketWork {
  constructor(private db: Db, private attachments: AttachmentStore, private outbox: Outbox) {}

  /**
   * Gives the number of the new ticket, or of the one that is there when this report came in before. `limited` false: an
   * administrator takes in a mail by hand.
   */
  create(reporterId: number, report: Report, limited = true): number {
    const { mail } = report;
    const earlier = !mail && this.sameReport(reporterId, report);
    if (earlier) return earlier;
    const { n } = this.db.prepare("SELECT COUNT(*) AS n FROM tickets WHERE reporter_id = ? AND created_at > ?").get(reporterId, minutesAgo(60)) as { n: number };
    if (limited && n >= MAX_REPORTS_PER_HOUR) throw new HttpError(429, "too_many_tickets");
    this.mustBeOpenCategory(report.categoryId);
    const { softwareId = null } = report;
    if (softwareId !== null) mustBeInUse(this.db, softwareId);
    const { lastInsertRowid } = this.db
      .prepare("INSERT INTO tickets (title, body, category_id, software_id, reporter_id, created_at, mail) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(report.title, report.body, report.categoryId, softwareId, reporterId, now(), mail ? JSON.stringify(mail) : null);
    const id = Number(lastInsertRowid);
    this.attachments.claim(report.attachmentIds, reporterId, id, null);
    // Whoever mails gets the number back: there is no page that shows it. On the page he does it himself, and then he gets no mail.
    const received: Notice = [mail?.takenInBy ? "takenIn" : "received", [reporterId]];
    this.outbox.add(id, null, mail ? (mail.takenInBy ?? null) : reporterId, received, ["new", candidates(this.db, report.categoryId, [reporterId])]);
    return id;
  }

  /** A reply, a note for staff, or a question that waits for the reporter. `mail` and `limited` as in `create`. `hasIt`: the reporter got these words already. */
  write(t: TicketRow, byId: number, message: { body: string; note: boolean; waiting: boolean; attachmentIds: string[]; mail?: StoredMail; hasIt?: boolean }, limited = true) {
    const kind = message.note ? "note" : "reply";
    const byReporter = t.reporterId === byId;
    const answers = byReporter && !message.note && t.status === "waiting";
    const status = message.waiting ? "waiting" : answers ? (t.assigneeId === null ? "new" : "busy") : t.status;
    // Without pictures the same words can be an answer to a new question. Then the status changes.
    if (!message.mail && this.earlier(t, byId, kind, message) && (message.attachmentIds.length > 0 || status === t.status)) return;

    if (limited) this.notTooMany(byId);
    const asked = this.whoAsked(t, byId);
    const id = this.addMessage(t.id, byId, kind, message.body, message.attachmentIds, message.mail);
    if (message.note) return this.outbox.add(t.id, id, byId, ["note", [...this.onIt(t), ...asked]]);

    this.setStatus(t.id, status);
    if (byReporter) this.outbox.add(t.id, id, byId, ["answer", [...this.onItOrCandidates(t, byId), ...asked]]);
    else this.outbox.add(t.id, id, byId, [message.waiting ? "question" : "reply", message.hasIt ? [] : [t.reporterId]]);
  }

  giveTo(t: TicketRow, personId: number, byId: number) {
    const first = !this.db.prepare("SELECT 1 FROM ticket_messages WHERE ticket_id = ? AND event ->> 'type' IN ('taken', 'assigned')").get(t.id);
    this.db.prepare("UPDATE tickets SET assignee_id = ?, status = iif(status = 'new', 'busy', status) WHERE id = ?").run(personId, t.id);
    this.removeHelper(t.id, personId);
    const event = this.addEvent(t.id, byId, personId === byId ? { type: "taken" } : { type: "assigned", personId });
    // Whoever had it has to know, or two people go on with the same thing.
    const hadIt: Notice = [personId === byId ? "takenOver" : "passedOn", [t.assigneeId]];
    this.outbox.add(t.id, event, byId, ["assigned", [personId]], hadIt, ["taken", first ? [t.reporterId] : []]);
  }

  release(t: TicketRow, byId: number | null) {
    this.db.prepare("UPDATE tickets SET assignee_id = NULL, status = 'new' WHERE id = ?").run(t.id);
    const event = this.addEvent(t.id, byId, { type: "released", personId: t.assigneeId });
    // Rond itself only does this to someone without a role: that person has nothing left to do here.
    const hadIt: Notice = ["madeFree", byId === null ? [] : [t.assigneeId]];
    // Who helps has to know that nobody has it any more. The others are chosen as if who had it and who gives it back are
    // not there: when they are the only one in the category, nobody else would hear it.
    this.outbox.add(t.id, event, byId, hadIt, ["returned", [...helperIds(this.db, t.id), ...candidates(this.db, t.categoryId, [t.assigneeId, byId])]]);
  }

  /** `body` becomes a note, also for the others who work on it. */
  askHelp(t: TicketRow, personId: number, byId: number, body?: string) {
    const others = this.onIt(t);
    if (others.includes(personId)) {
      if (this.didAsk(t.id, personId, byId, body)) return;
      throw new HttpError(409, "already_on_it");
    }
    this.db.prepare("INSERT INTO ticket_helpers (ticket_id, user_id) VALUES (?, ?)").run(t.id, personId);
    const event = this.addEvent(t.id, byId, { type: "help", personId });
    const note = body ? this.addMessage(t.id, byId, "note", body) : null;
    this.outbox.add(t.id, note ?? event, byId, ["help", [personId]], ["note", note ? others : []]);
  }

  endHelp(ticketId: number, personId: number, byId: number | null) {
    if (this.removeHelper(ticketId, personId)) this.addEvent(ticketId, byId, { type: "helpEnded", personId });
  }

  changeStatus(t: TicketRow, status: Status, byId: number) {
    this.setStatus(t.id, status);
    this.addEvent(t.id, byId, { type: "status", status });
  }

  /** To another category. */
  move(t: TicketRow, categoryId: number, byId: number) {
    this.mustBeOpenCategory(categoryId);
    this.db.prepare("UPDATE tickets SET category_id = ? WHERE id = ?").run(categoryId, t.id);
    const event = this.addEvent(t.id, byId, { type: "category", categoryId });
    if (this.onIt(t).length > 0) return;
    // It is still free, and now up to other people. Whoever is in the old category as well has already heard about it.
    const known = candidates(this.db, t.categoryId);
    // As if who reported it is not there, like with a new report. Unless they move it themselves: then they want to do it.
    this.outbox.add(t.id, event, byId, ["moved", candidates(this.db, categoryId, byId === t.reporterId ? [] : [t.reporterId]).filter((id) => !known.includes(id))]);
  }

  /** Without a line in the history and without a mail: nobody has anything to do because of it. */
  setSoftware(t: TicketRow, softwareId: number | null) {
    if (softwareId !== null) mustBeInUse(this.db, softwareId);
    this.db.prepare("UPDATE tickets SET software_id = ? WHERE id = ?").run(softwareId, t.id);
  }

  setUrgent(t: TicketRow, urgent: boolean, byId: number) {
    this.db.prepare("UPDATE tickets SET urgent = ? WHERE id = ?").run(Number(urgent), t.id);
    this.addEvent(t.id, byId, { type: "urgent", urgent });
  }

  /** `body` becomes a last reply, unless it is in already: when the answer to a reply gets lost, its words go along with this. */
  close(t: TicketRow, byId: number, { body, attachmentIds }: Words) {
    this.notTooMany(byId);
    const reply = body ? (this.earlier(t, byId, "reply", { body, attachmentIds }) ?? this.addMessage(t.id, byId, "reply", body, attachmentIds)) : null;
    const event = this.addEvent(t.id, byId, { type: "closed" });
    // The time of the event, because closing it is also its last change.
    this.db.prepare("UPDATE tickets SET status = 'done', closed_at = (SELECT created_at FROM ticket_messages WHERE id = ?) WHERE id = ?").run(event, t.id);
    // Whoever works on it has to know as well, or they go on for nothing.
    const onIt: Notice = [t.reporterId === byId ? "closedByReporter" : "closedByColleague", this.onIt(t)];
    this.outbox.add(t.id, reply ?? event, byId, ["closed", [t.reporterId]], onIt);
  }

  reopen(t: TicketRow, byId: number, words: Words & { body: string }) {
    this.notTooMany(byId);
    // Somebody can have lost their role while the ticket was closed.
    const working = staffIds(this.db);
    const assigneeId = working.has(t.assigneeId) ? t.assigneeId : null;
    for (const id of helperIds(this.db, t.id)) if (!working.has(id)) this.removeHelper(t.id, id);
    this.db.prepare("UPDATE tickets SET status = ?, assignee_id = ?, closed_at = NULL WHERE id = ?").run(assigneeId === null ? "new" : "busy", assigneeId, t.id);
    this.addEvent(t.id, byId, { type: "reopened" });
    const earlier = this.earlier(t, byId, "reply", words); // like with closing; whoever reported it has had that mail then
    const reply = earlier ?? this.addMessage(t.id, byId, "reply", words.body, words.attachmentIds);
    this.outbox.add(t.id, reply, byId, ["reopened", this.onItOrCandidates({ ...t, assigneeId }, byId)], ["reply", earlier ? [] : [t.reporterId]]);
  }

  /** Whether this person has just closed it or opened it again, with these words: then the answer got lost on its way back. */
  didJust(what: "closed" | "reopened", t: TicketRow, byId: number, { body, attachmentIds }: Words) {
    if ((t.status === "done") !== (what === "closed")) return false;
    const mine = this.db
      .prepare("SELECT id, body, event ->> 'type' AS type FROM ticket_messages WHERE ticket_id = ? AND author_id = ? AND kind != 'note' AND created_at > ?")
      .all(t.id, byId, minutesAgo(AGAIN_MINUTES)) as { id: number; body: string; type: EventType | null }[];
    return mine.some((m) => m.type === what) && (!body || mine.some((m) => m.body === body && this.hasPictures(t.id, m.id, attachmentIds)));
  }

  /** For good. Gives the ids of its screenshots: delete those files after the transaction. */
  remove(ticketId: number): string[] {
    const files = this.db.prepare("SELECT id FROM attachments WHERE ticket_id = ?").all(ticketId) as { id: string }[];
    this.db.prepare("DELETE FROM tickets WHERE id = ?").run(ticketId);
    return files.map((f) => f.id);
  }

  /** Without a role nobody can have work: open tickets become free again, and categories lose that person. */
  freeWork() {
    const working = JSON.stringify([...staffIds(this.db)]);
    const NOT_WORKING = "NOT IN (SELECT value FROM json_each(?))";
    this.db.prepare(`DELETE FROM category_fixers WHERE user_id ${NOT_WORKING}`).run(working);
    const helping = this.db
      .prepare(`SELECT h.ticket_id, h.user_id FROM ticket_helpers h JOIN tickets t ON t.id = h.ticket_id WHERE t.closed_at IS NULL AND h.user_id ${NOT_WORKING}`)
      .all(working) as { ticket_id: number; user_id: number }[];
    for (const h of helping) this.endHelp(h.ticket_id, h.user_id, null);
    const theirs = this.db.prepare(`SELECT id FROM tickets WHERE closed_at IS NULL AND assignee_id IS NOT NULL AND assignee_id ${NOT_WORKING}`).all(working) as { id: number }[];
    for (const { id } of theirs) this.release(findTicket(this.db, id)!, null);
  }

  // ---- parts ---------------------------------------------------------------

  /**
   * When it was closed since, the same words mean that it went wrong again. The same pictures cannot: each is sent only
   * once. Somebody can have moved it to another category meanwhile. The same words about other software are another
   * report. Unless the pictures are the same: then a colleague changed the software, and nothing else tells that.
   */
  private sameReport(reporterId: number, { categoryId, softwareId = null, title, body, attachmentIds }: Report) {
    const earlier = this.db
      .prepare(
        `SELECT id FROM tickets t WHERE reporter_id = ? AND title = ? AND body = ? AND created_at > ? AND (closed_at IS NULL OR ?) AND (software_id IS ? OR ?)
         AND (category_id = ? OR EXISTS (SELECT 1 FROM ticket_messages WHERE ticket_id = t.id AND event ->> 'type' = 'category'))`,
      )
      .all(reporterId, title, body, minutesAgo(AGAIN_MINUTES), attachmentIds.length, softwareId, attachmentIds.length, categoryId) as { id: number }[];
    return earlier.find(({ id }) => this.hasPictures(id, null, attachmentIds))?.id;
  }
  /**
   * The message that is in already with these words. The same pictures say that for sure: each is sent only once. Without
   * them it has to be what was said last. Closing by somebody else counts as something that was said, so then the words are
   * news. A note does not, for a reply: only staff may know that it is there.
   */
  private earlier(t: TicketRow, authorId: number, kind: "reply" | "note", { body, attachmentIds }: Words & { body: string }) {
    const said = this.db
      .prepare("SELECT id, author_id AS authorId, kind, body FROM ticket_messages WHERE ticket_id = ? AND (kind IN ('reply', ?) OR event ->> 'type' = 'closed' AND author_id IS NOT ?) AND created_at > ? ORDER BY id DESC")
      .all(t.id, kind, authorId, minutesAgo(AGAIN_MINUTES)) as { id: number; authorId: number | null; kind: string; body: string }[];
    const possible = attachmentIds.length > 0 ? said : said.slice(0, 1);
    return possible.find((m) => m.authorId === authorId && m.kind === kind && m.body === body && this.hasPictures(t.id, m.id, attachmentIds))?.id;
  }
  /** Whether this person has just asked this colleague, with these words. */
  private didAsk(ticketId: number, personId: number, byId: number, body?: string) {
    const mine = this.db
      .prepare("SELECT kind, body, event ->> 'type' AS type, event ->> 'personId' AS personId FROM ticket_messages WHERE ticket_id = ? AND author_id = ? AND created_at > ?")
      .all(ticketId, byId, minutesAgo(AGAIN_MINUTES)) as { kind: string; body: string; type: EventType | null; personId: number | null }[];
    return mine.some((m) => m.type === "help" && m.personId === personId) && (!body || mine.some((m) => m.kind === "note" && m.body === body));
  }
  private hasPictures(ticketId: number, messageId: number | null, ids: string[]) {
    const pictures = this.db.prepare("SELECT id FROM attachments WHERE ticket_id = ? AND message_id IS ? ORDER BY position").all(ticketId, messageId) as { id: string }[];
    return pictures.map((p) => p.id).join() === ids.join();
  }

  private notTooMany(personId: number) {
    const { n } = this.db.prepare("SELECT COUNT(*) AS n FROM ticket_messages WHERE author_id = ? AND created_at > ?").get(personId, minutesAgo(60)) as { n: number };
    if (n >= MAX_MESSAGES_PER_HOUR && !staffIds(this.db).has(personId)) throw new HttpError(429, "too_many_messages");
  }

  /** Who works on it. A closed ticket can still have the name of someone who has no role any more. */
  private onIt(t: TicketRow) {
    const working = staffIds(this.db);
    return [t.assigneeId, ...helperIds(this.db, t.id)].filter((id) => working.has(id));
  }
  /**
   * The colleagues who can have asked for what this person says now, also when they do not work on it: who wrote something
   * since this person last answered. What somebody says in a row is one answer. Whoever had it or helped, and is done with
   * it, can only be asked something back. Opening a ticket again starts from the beginning. Only what this person can read
   * counts, and not what the reporter said in a reply: a note is no answer to that.
   */
  private whoAsked(t: TicketRow, byId: number) {
    const working = staffIds(this.db);
    const history = this.db
      .prepare("SELECT author_id AS authorId, kind, event ->> 'type' AS type, event ->> 'personId' AS personId FROM ticket_messages WHERE ticket_id = ? AND (kind != 'note' OR ?) ORDER BY id")
      .all(t.id, Number(working.has(byId))) as { authorId: number | null; kind: Message["kind"]; type: EventType | null; personId: number | null }[];
    const asked = new Set<number | null>();
    /** Who wrote something, is done with it since then, and did not hear this person after that. */
    const done = new Set<number | null>();
    const canAskBack = (holder: number | null) => holder === null || holder === byId;
    let answered = false;
    let askedHelp = false;
    let holder: number | null = null;
    for (const { authorId, kind, type, personId } of history) {
      const toHelper = askedHelp;
      askedHelp = type === "help" && authorId === byId;
      if (type) {
        const changesHands = type === "taken" || type === "assigned" || type === "released";
        const left = changesHands ? holder : type === "helpEnded" ? personId : null;
        if (asked.delete(left)) done.add(left);
        if (changesHands) holder = type === "taken" ? authorId : type === "assigned" ? personId : null;
        if (type === "reopened") [asked, done].forEach((people) => people.clear());
      } else if (authorId === byId) {
        // Whoever asked something does not hear what is said to the reporter, nor the words that come with asking for help.
        if (kind === "reply" ? byId !== t.reporterId : toHelper) continue;
        answered = true;
        if (canAskBack(holder)) done.clear();
      } else if (kind === "note" || authorId !== t.reporterId) {
        if (answered) asked.clear();
        answered = false;
        asked.add(authorId);
        done.delete(authorId);
      }
    }
    return [...asked, ...(canAskBack(t.assigneeId) ? done : [])].filter((id) => working.has(id));
  }
  /** Whoever works on it. While nobody has it also who can take it: a colleague who helps thinks that somebody else does it. */
  private onItOrCandidates(t: TicketRow, byId: number) {
    const onIt = this.onIt(t);
    return onIt.includes(t.assigneeId) ? onIt : [...onIt, ...candidates(this.db, t.categoryId, [byId])];
  }

  private mustBeOpenCategory(id: number) {
    if (!this.db.prepare("SELECT 1 FROM categories WHERE id = ? AND archived = 0").get(id)) throw new HttpError(400, "category_unknown");
  }
  private setStatus(ticketId: number, status: Status) {
    this.db.prepare("UPDATE tickets SET status = ? WHERE id = ?").run(status, ticketId);
  }
  private removeHelper(ticketId: number, personId: number) {
    return Number(this.db.prepare("DELETE FROM ticket_helpers WHERE ticket_id = ? AND user_id = ?").run(ticketId, personId).changes) === 1;
  }

  private addMessage(ticketId: number, authorId: number, kind: "reply" | "note", body: string, files: string[] = [], mail?: StoredMail) {
    const id = this.insertMessage(ticketId, authorId, kind, kind === "note", body, null, mail);
    this.attachments.claim(files, authorId, ticketId, id);
    return id;
  }
  private addEvent(ticketId: number, authorId: number | null, event: StoredEvent) {
    return this.insertMessage(ticketId, authorId, "event", INTERNAL_EVENTS.includes(event.type), "", JSON.stringify(event));
  }
  private insertMessage(ticketId: number, authorId: number | null, kind: "reply" | "note" | "event", internal: boolean, body: string, event: string | null, mail?: StoredMail) {
    return Number(
      this.db
        .prepare("INSERT INTO ticket_messages (ticket_id, author_id, kind, internal, body, event, created_at, mail) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
        .run(ticketId, authorId, kind, Number(internal), body, event, now(), mail ? JSON.stringify(mail) : null).lastInsertRowid,
    );
  }
}

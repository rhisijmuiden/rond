import { HttpError, type Db } from "@rond/platform";
import type { AttachmentStore } from "./attachments.js";
import type { Notice, Outbox } from "./mail/outbox.js";
import { goesTo, staffIds, wantsMailAboutNew } from "./people.js";
import type { Status } from "./ticket-rules.js";
import { findTicket, helperIds, type EventType, type StoredEvent, type TicketRow } from "./ticket-view.js";

const MAX_REPORTS_PER_HOUR = 20;
/** Replies, closing and reopening, over all tickets of someone without a role: every one of them mails people. */
const MAX_MESSAGES_PER_HOUR = 60;
/** How staff divide the work is not something the reporter hears about. */
const INTERNAL_EVENTS: EventType[] = ["help", "helpEnded", "urgent"];

const now = () => new Date().toISOString();
const hourAgo = () => new Date(Date.now() - 60 * 60_000).toISOString();

/**
 * Everything that can happen to a ticket, each with its line in the history and its mail. Always call it in a transaction.
 * Whether this person may do it is decided before that, in ticket-rules.ts. `byId` null: Rond does it itself.
 */
export class TicketWork {
  constructor(private db: Db, private attachments: AttachmentStore, private outbox: Outbox) {}

  /** Gives the number of the new ticket. */
  create(reporterId: number, report: { categoryId: number; title: string; body: string; attachmentIds: string[] }): number {
    const { n } = this.db.prepare("SELECT COUNT(*) AS n FROM tickets WHERE reporter_id = ? AND created_at > ?").get(reporterId, hourAgo()) as { n: number };
    if (n >= MAX_REPORTS_PER_HOUR) throw new HttpError(429, "too_many_tickets");
    this.mustBeOpenCategory(report.categoryId);
    const { lastInsertRowid } = this.db
      .prepare("INSERT INTO tickets (title, body, category_id, reporter_id, created_at) VALUES (?, ?, ?, ?, ?)")
      .run(report.title, report.body, report.categoryId, reporterId, now());
    const id = Number(lastInsertRowid);
    this.attachments.claim(report.attachmentIds, reporterId, id, null);
    this.outbox.add(id, null, reporterId, ["new", this.candidates(report.categoryId, [reporterId])]);
    return id;
  }

  /** A reply, a note for staff, or a question that waits for the reporter. */
  write(t: TicketRow, byId: number, message: { body: string; note: boolean; waiting: boolean; attachmentIds: string[] }) {
    this.notTooMany(byId);
    const id = this.addMessage(t.id, byId, message.note ? "note" : "reply", message.body, message.attachmentIds);
    if (message.note) return this.outbox.add(t.id, id, byId, ["note", this.onIt(t)]);

    const byReporter = t.reporterId === byId;
    if (message.waiting) this.setStatus(t.id, "waiting");
    else if (byReporter && t.status === "waiting") this.setStatus(t.id, t.assigneeId === null ? "new" : "busy");
    if (byReporter) this.outbox.add(t.id, id, byId, ["answer", this.onItOrCandidates(t, byId)]);
    else this.outbox.add(t.id, id, byId, [message.waiting ? "question" : "reply", [t.reporterId]]);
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
    // As if who had it and who gives it back are not there. Or nobody would hear it when they are the only one in the category.
    this.outbox.add(t.id, event, byId, hadIt, ["returned", this.candidates(t.categoryId, [t.assigneeId, byId])]);
  }

  /** `body` becomes a note, also for the others who work on it. */
  askHelp(t: TicketRow, personId: number, byId: number, body?: string) {
    const others = this.onIt(t);
    if (others.includes(personId)) throw new HttpError(409, "already_on_it");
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
    const known = this.candidates(t.categoryId);
    // As if who reported it is not there, like with a new report. Unless they move it themselves: then they want to do it.
    this.outbox.add(t.id, event, byId, ["moved", this.candidates(categoryId, byId === t.reporterId ? [] : [t.reporterId]).filter((id) => !known.includes(id))]);
  }

  setUrgent(t: TicketRow, urgent: boolean, byId: number) {
    this.db.prepare("UPDATE tickets SET urgent = ? WHERE id = ?").run(Number(urgent), t.id);
    this.addEvent(t.id, byId, { type: "urgent", urgent });
  }

  /** `body` becomes a last reply. */
  close(t: TicketRow, byId: number, body?: string) {
    this.notTooMany(byId);
    const reply = body ? this.addMessage(t.id, byId, "reply", body) : null;
    const event = this.addEvent(t.id, byId, { type: "closed" });
    // The time of the event, because closing it is also its last change.
    this.db.prepare("UPDATE tickets SET status = 'done', closed_at = (SELECT created_at FROM ticket_messages WHERE id = ?) WHERE id = ?").run(event, t.id);
    // Whoever works on it has to know as well, or they go on for nothing.
    const onIt: Notice = [t.reporterId === byId ? "closedByReporter" : "closedByColleague", this.onIt(t)];
    this.outbox.add(t.id, reply ?? event, byId, ["closed", [t.reporterId]], onIt);
  }

  reopen(t: TicketRow, byId: number, body: string) {
    this.notTooMany(byId);
    // Somebody can have lost their role while the ticket was closed.
    const working = staffIds(this.db);
    const assigneeId = working.has(t.assigneeId) ? t.assigneeId : null;
    for (const id of helperIds(this.db, t.id)) if (!working.has(id)) this.removeHelper(t.id, id);
    this.db.prepare("UPDATE tickets SET status = ?, assignee_id = ?, closed_at = NULL WHERE id = ?").run(assigneeId === null ? "new" : "busy", assigneeId, t.id);
    this.addEvent(t.id, byId, { type: "reopened" });
    const reply = this.addMessage(t.id, byId, "reply", body);
    this.outbox.add(t.id, reply, byId, ["reopened", this.onItOrCandidates({ ...t, assigneeId }, byId)], ["reply", [t.reporterId]]);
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

  private notTooMany(personId: number) {
    const { n } = this.db.prepare("SELECT COUNT(*) AS n FROM ticket_messages WHERE author_id = ? AND created_at > ?").get(personId, hourAgo()) as { n: number };
    if (n >= MAX_MESSAGES_PER_HOUR && !staffIds(this.db).has(personId)) throw new HttpError(429, "too_many_messages");
  }

  /** Who works on it. A closed ticket can still have the name of someone who has no role any more. */
  private onIt(t: TicketRow) {
    const working = staffIds(this.db);
    return [t.assigneeId, ...helperIds(this.db, t.id)].filter((id) => working.has(id));
  }
  /** Who hears about a ticket in this category that nobody works on, and can take it. As if the people in `except` are not there. */
  private candidates(categoryId: number, except?: (number | null)[]) {
    return goesTo(this.db, except)(categoryId)
      .map((p) => p.id)
      .filter((id) => wantsMailAboutNew(this.db, id));
  }
  private onItOrCandidates(t: TicketRow, byId: number) {
    const onIt = this.onIt(t);
    return onIt.length > 0 ? onIt : this.candidates(t.categoryId, [byId]);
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

  private addMessage(ticketId: number, authorId: number, kind: "reply" | "note", body: string, files: string[] = []) {
    const id = this.insertMessage(ticketId, authorId, kind, kind === "note", body, null);
    this.attachments.claim(files, authorId, ticketId, id);
    return id;
  }
  private addEvent(ticketId: number, authorId: number | null, event: StoredEvent) {
    return this.insertMessage(ticketId, authorId, "event", INTERNAL_EVENTS.includes(event.type), "", JSON.stringify(event));
  }
  private insertMessage(ticketId: number, authorId: number | null, kind: "reply" | "note" | "event", internal: boolean, body: string, event: string | null) {
    return Number(
      this.db
        .prepare("INSERT INTO ticket_messages (ticket_id, author_id, kind, internal, body, event, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run(ticketId, authorId, kind, Number(internal), body, event, now()).lastInsertRowid,
    );
  }
}

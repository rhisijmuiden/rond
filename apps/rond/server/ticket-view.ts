import { isStaff, type Db, type SessionUser } from "@rond/platform";
import type { Attachment } from "./attachments.js";
import type { Name } from "./categories.js";
import { peopleById, type Person } from "./people.js";
import { can, maySee, type Status, type TicketState } from "./ticket-rules.js";

/** What somebody gets to see of tickets. The types are those of docs/api-contract.md. */

export interface TicketSummary {
  id: number;
  title: string;
  category: { id: number; name: Name };
  status: Status;
  urgent: boolean;
  reporter: Person | null;
  assignee: Person | null;
  helpers: Person[];
  createdAt: string;
  updatedAt: string;
  closedAt: string | null;
  unread: boolean;
}

export type EventType = "taken" | "assigned" | "released" | "help" | "helpEnded" | "status" | "category" | "urgent" | "closed" | "reopened";
/** An event in the database. */
export interface StoredEvent {
  type: EventType;
  personId?: number | null;
  status?: Status;
  categoryId?: number;
  urgent?: boolean;
}
export interface TicketEvent {
  type: EventType;
  person?: Person | null;
  status?: Status;
  category?: Name;
  urgent?: boolean;
}
export interface Message {
  id: number;
  kind: "reply" | "note" | "event";
  author: Person | null;
  body: string;
  createdAt: string;
  attachments: Attachment[];
  event?: TicketEvent;
}

export interface Ticket extends TicketSummary {
  body: string;
  attachments: Attachment[];
  messages: Message[];
  can: ReturnType<typeof can>;
}

export interface TicketRow extends TicketState {
  id: number;
  title: string;
  body: string;
  categoryId: number;
  urgent: number;
}

export const findTicket = (db: Db, id: number) =>
  db
    .prepare("SELECT id, title, body, category_id AS categoryId, status, urgent, reporter_id AS reporterId, assignee_id AS assigneeId FROM tickets WHERE id = ?")
    .get(id) as TicketRow | undefined;

export const helperIds = (db: Db, ticketId: number) => (db.prepare("SELECT user_id AS id FROM ticket_helpers WHERE ticket_id = ?").all(ticketId) as { id: number }[]).map((r) => r.id);

export function categoryNames(db: Db): Map<number, Name> {
  const rows = db.prepare("SELECT id, name_en, name_nl FROM categories").all() as { id: number; name_en: string; name_nl: string }[];
  return new Map(rows.map((r) => [r.id, { en: r.name_en, nl: r.name_nl }]));
}

type SummaryRow = Record<"id" | "category_id" | "urgent" | "unread", number> &
  Record<"title" | "created_at" | "updated_at", string> & { status: Status; reporter_id: number | null; assignee_id: number | null; closed_at: string | null };

/**
 * :staff decides whether internal messages exist, also for the time of the last change and for "unread", or a customer
 * could tell that there is a note.
 */
const SELECT = `
  SELECT t.id, t.title, t.category_id, t.status, t.urgent, t.reporter_id, t.assignee_id, t.created_at, t.closed_at,
    COALESCE((SELECT m.created_at FROM ticket_messages m WHERE m.ticket_id = t.id AND (m.internal = 0 OR :staff) ORDER BY m.id DESC LIMIT 1), t.created_at) AS updated_at,
    (t.reporter_id IS :me OR t.assignee_id IS :me OR EXISTS (SELECT 1 FROM ticket_helpers h WHERE h.ticket_id = t.id AND h.user_id = :me))
      AND EXISTS (
        SELECT 1 FROM ticket_messages m WHERE m.ticket_id = t.id AND (m.internal = 0 OR :staff) AND m.author_id IS NOT :me
          AND m.id > COALESCE((SELECT s.message_id FROM ticket_seen s WHERE s.ticket_id = t.id AND s.user_id = :me), 0)
      ) AS unread
  FROM tickets t`;

function summaries(db: Db, me: SessionUser, rest: string, params: Record<string, string | number | null> = {}): TicketSummary[] {
  const staff = isStaff(me);
  const rows = db.prepare(`${SELECT} ${rest}`).all({ me: me.id, staff: Number(staff), ...params }) as unknown as SummaryRow[];
  const helpers = staff
    ? (db.prepare("SELECT ticket_id, user_id FROM ticket_helpers WHERE ticket_id IN (SELECT value FROM json_each(?))").all(JSON.stringify(rows.map((r) => r.id))) as { ticket_id: number; user_id: number }[])
    : [];
  const person = peopleById(db, [...rows.flatMap((r) => [r.reporter_id, r.assignee_id]), ...helpers.map((h) => h.user_id)]);
  const names = categoryNames(db);
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    category: { id: r.category_id, name: names.get(r.category_id)! },
    status: r.status,
    urgent: staff && r.urgent === 1,
    reporter: person(r.reporter_id),
    assignee: person(r.assignee_id),
    helpers: helpers.filter((h) => h.ticket_id === r.id).map((h) => person(h.user_id)!),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    closedAt: r.closed_at,
    unread: r.unread === 1,
  }));
}

/** What `me` reported: open ones first, the last changed on top, then the 20 that were closed last. */
export const myTickets = (db: Db, me: SessionUser) => [
  ...summaries(db, me, "WHERE t.reporter_id = :me AND t.closed_at IS NULL ORDER BY updated_at DESC, t.id DESC"),
  ...summaries(db, me, "WHERE t.reporter_id = :me AND t.closed_at IS NOT NULL ORDER BY t.closed_at DESC, t.id DESC LIMIT 20"),
];

export const openTickets = (db: Db, me: SessionUser) => summaries(db, me, "WHERE t.closed_at IS NULL ORDER BY t.urgent DESC, t.id");

const PAGE = 50;

/** Closed tickets with all words of `q` in the title or the report, or with `q` as number ("12" or "#12"). */
export function doneTickets(db: Db, me: SessionUser, q: string, before: number | null) {
  const words = q.split(/\s+/).filter(Boolean).map((word) => `%${word.replace(/[\\%_]/g, "\\$&")}%`);
  const list = summaries(
    db,
    me,
    `WHERE t.closed_at IS NOT NULL
       AND (:before IS NULL OR (t.closed_at, t.id) < (SELECT b.closed_at, b.id FROM tickets b WHERE b.id = :before))
       AND (t.id = :number OR NOT EXISTS (
         SELECT 1 FROM json_each(:words) w WHERE t.title NOT LIKE w.value ESCAPE '\\' AND t.body NOT LIKE w.value ESCAPE '\\'))
     ORDER BY t.closed_at DESC, t.id DESC LIMIT ${PAGE + 1}`,
    { before, number: Number(/^#?(\d{1,15})$/.exec(q)?.[1] ?? 0), words: JSON.stringify(words) },
  );
  return { tickets: list.slice(0, PAGE), more: list.length > PAGE };
}

/** The whole ticket, or undefined when there is none that `me` may see. */
export function readTicket(db: Db, me: SessionUser, id: number): Ticket | undefined {
  const row = findTicket(db, id);
  if (!row || !maySee(row, me)) return undefined;
  const [summary] = summaries(db, me, "WHERE t.id = :id", { id });

  const rows = db
    .prepare("SELECT id, kind, author_id, body, event, created_at FROM ticket_messages WHERE ticket_id = ? AND (internal = 0 OR ?) ORDER BY id")
    .all(id, Number(isStaff(me))) as { id: number; kind: Message["kind"]; author_id: number | null; body: string; event: string | null; created_at: string }[];
  const files = db.prepare("SELECT id, name, type, size, width, height, message_id FROM attachments WHERE ticket_id = ? ORDER BY position").all(id) as unknown as (Attachment & { message_id: number | null })[];
  const attachmentsOf = (messageId: number | null): Attachment[] => files.filter((f) => f.message_id === messageId).map(({ message_id: _, ...file }) => file);

  const events = rows.map((r) => (r.event ? (JSON.parse(r.event) as StoredEvent) : null));
  const person = peopleById(db, [...rows.map((r) => r.author_id), ...events.map((e) => e?.personId)]);
  const names = categoryNames(db);
  const view = ({ personId, categoryId, ...rest }: StoredEvent): TicketEvent => ({
    ...rest,
    ...(personId === undefined ? {} : { person: person(personId) }),
    ...(categoryId === undefined ? {} : { category: names.get(categoryId) }),
  });
  return {
    ...summary!,
    body: row.body,
    attachments: attachmentsOf(null),
    messages: rows.map((r, i) => ({
      id: r.id,
      kind: r.kind,
      author: person(r.author_id),
      body: r.body,
      createdAt: r.created_at,
      attachments: attachmentsOf(r.id),
      ...(events[i] ? { event: view(events[i]) } : {}),
    })),
    can: can(row, me),
  };
}

/** Everything in the ticket up to now is no longer new for this person. */
export function markSeen(db: Db, ticketId: number, userId: number) {
  db.prepare(
    `INSERT INTO ticket_seen (ticket_id, user_id, message_id)
       SELECT :ticket, :user, COALESCE(MAX(id), 0) FROM ticket_messages WHERE ticket_id = :ticket
       ON CONFLICT DO UPDATE SET message_id = excluded.message_id WHERE message_id < excluded.message_id`,
  ).run({ ticket: ticketId, user: userId });
}

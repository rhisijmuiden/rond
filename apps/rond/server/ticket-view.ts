import { isStaff, type Db, type SessionUser } from "@rond/platform";
import type { SoftwareName } from "../shared/software/contract.js";
import type { Attachment } from "./attachments.js";
import type { Name } from "./categories.js";
import { mailAddress, peopleById, type Person } from "./people.js";
import { softwareNames } from "./software/names.js";
import { can, maySee, type Status, type TicketState } from "./ticket-rules.js";

/** What somebody gets to see of tickets. The types are those of docs/api-contract.md. */

export interface TicketSummary {
  id: number;
  title: string;
  category: { id: number; name: Name };
  /** What it is about. Also when that is not in use any more. */
  software: SoftwareName | null;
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
/** A file that came along with a mail, only to download. */
export interface MailFile {
  id: string;
  name: string;
  size: number;
}
/** A file that did not come along. The name is empty when nobody knows which files there were. */
export interface LeftOut {
  name: string;
  why: "kind" | "link" | "size" | "count" | "failed";
}
/** How something came in by mail. */
interface ByMail {
  at: string;
  leftOut?: LeftOut[];
  small?: number;
  cut?: true;
  /** For staff only: an administrator took it in by hand, and Rond did not check who sent it. */
  takenInBy?: Person | null;
}
/** The same in the database. */
export type StoredMail = Omit<ByMail, "takenInBy"> & { takenInBy?: number };
export interface Message {
  id: number;
  kind: "reply" | "note" | "event";
  author: Person | null;
  body: string;
  createdAt: string;
  attachments: Attachment[];
  files: MailFile[];
  mail?: ByMail;
  event?: TicketEvent;
}

export interface Ticket extends TicketSummary {
  body: string;
  attachments: Attachment[];
  files: MailFile[];
  mail?: ByMail;
  messages: Message[];
  /** For staff only: there is an address to mail to and mail arrives there, so whoever reported it also hears about a question. */
  reporterReachable?: boolean;
  can: ReturnType<typeof can>;
}

export interface TicketRow extends TicketState {
  id: number;
  title: string;
  body: string;
  categoryId: number;
  softwareId: number | null;
  urgent: number;
  createdAt: string;
  /** JSON of `StoredMail`. */
  mail: string | null;
}

export const findTicket = (db: Db, id: number) =>
  db
    .prepare("SELECT id, title, body, category_id AS categoryId, software_id AS softwareId, status, urgent, reporter_id AS reporterId, assignee_id AS assigneeId, created_at AS createdAt, mail FROM tickets WHERE id = ?")
    .get(id) as TicketRow | undefined;

export const helperIds = (db: Db, ticketId: number) => (db.prepare("SELECT user_id AS id FROM ticket_helpers WHERE ticket_id = ?").all(ticketId) as { id: number }[]).map((r) => r.id);

export function categoryNames(db: Db): Map<number, Name> {
  const rows = db.prepare("SELECT id, name_en, name_nl FROM categories").all() as { id: number; name_en: string; name_nl: string }[];
  return new Map(rows.map((r) => [r.id, { en: r.name_en, nl: r.name_nl }]));
}

type SummaryRow = Record<"id" | "category_id" | "urgent" | "unread", number> &
  Record<"title" | "created_at" | "updated_at", string> & { status: Status; software_id: number | null; reporter_id: number | null; assignee_id: number | null; closed_at: string | null };

// Parts of SQL about ticket `t` and reader :me, shared by the lists and the counts so they always agree.

/**
 * :staff decides whether internal messages exist, also for the time of the last change and for "unread", or a customer
 * could tell that there is a note.
 */
const VISIBLE = "m.ticket_id = t.id AND (m.internal = 0 OR :staff)";
const ON_IT = "(t.assignee_id IS :me OR EXISTS (SELECT 1 FROM ticket_helpers h WHERE h.ticket_id = t.id AND h.user_id = :me))";
/** Someone else added something since :me last opened it. */
const HAS_NEWS = `EXISTS (
  SELECT 1 FROM ticket_messages m WHERE ${VISIBLE} AND m.author_id IS NOT :me
    AND m.id > COALESCE((SELECT s.message_id FROM ticket_seen s WHERE s.ticket_id = t.id AND s.user_id = :me), 0))`;
/** What :me reported: everything that is open, and the 20 that were closed last. */
const MINE = `t.id IN (
  SELECT id FROM tickets WHERE reporter_id = :me AND closed_at IS NULL
  UNION ALL
  SELECT id FROM (SELECT id FROM tickets WHERE reporter_id = :me AND closed_at IS NOT NULL ORDER BY closed_at DESC, id DESC LIMIT 20))`;

const SELECT = `
  SELECT t.id, t.title, t.category_id, t.software_id, t.status, t.urgent, t.reporter_id, t.assignee_id, t.created_at, t.closed_at,
    COALESCE((SELECT m.created_at FROM ticket_messages m WHERE ${VISIBLE} ORDER BY m.id DESC LIMIT 1), t.created_at) AS updated_at,
    (t.reporter_id IS :me OR ${ON_IT}) AND ${HAS_NEWS} AS unread
  FROM tickets t`;

const reader = (me: SessionUser) => ({ me: me.id, staff: Number(isStaff(me)) });

function summaries(db: Db, me: SessionUser, rest: string, params: Record<string, string | number | null> = {}): TicketSummary[] {
  const staff = isStaff(me);
  const rows = db.prepare(`${SELECT} ${rest}`).all({ ...reader(me), ...params }) as unknown as SummaryRow[];
  const helpers = staff
    ? (db.prepare("SELECT ticket_id, user_id FROM ticket_helpers WHERE ticket_id IN (SELECT value FROM json_each(?))").all(JSON.stringify(rows.map((r) => r.id))) as { ticket_id: number; user_id: number }[])
    : [];
  const person = peopleById(db, [...rows.flatMap((r) => [r.reporter_id, r.assignee_id]), ...helpers.map((h) => h.user_id)]);
  const names = categoryNames(db);
  const software = softwareNames(db);
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    category: { id: r.category_id, name: names.get(r.category_id)! },
    software: software(r.software_id),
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

/** Open ones first, the last changed on top, then the last closed on top. `older`: how many closed ones are not in it. */
export function myTickets(db: Db, me: SessionUser, all: boolean) {
  const tickets = summaries(db, me, `WHERE ${all ? "t.reporter_id = :me" : MINE} ORDER BY t.closed_at IS NOT NULL, COALESCE(t.closed_at, updated_at) DESC, t.id DESC`);
  const { n } = db.prepare("SELECT COUNT(*) AS n FROM tickets WHERE reporter_id = ?").get(me.id) as { n: number };
  return { tickets, older: n - tickets.length };
}

export const openTickets = (db: Db, me: SessionUser) => summaries(db, me, "WHERE t.closed_at IS NULL ORDER BY t.urgent DESC, t.id");

export interface TicketCounts {
  /** In `myTickets`, without the older ones. */
  mineUnread: number;
  /** In `openTickets`, for staff only. `assigned`: yours, or you were asked for help. */
  open?: number;
  free?: number;
  assigned?: number;
  assignedUnread?: number;
}
/** Every open browser asks for these all the time, so they are counted by the database, without making the lists. */
export function ticketCounts(db: Db, me: SessionUser): TicketCounts {
  const mine = db.prepare(`SELECT COUNT(*) AS mineUnread FROM tickets t WHERE ${MINE} AND ${HAS_NEWS}`).get(reader(me)) as unknown as TicketCounts;
  if (!isStaff(me)) return mine;
  const open = db
    .prepare(
      `SELECT COUNT(*) AS open, COUNT(*) FILTER (WHERE t.assignee_id IS NULL) AS free,
         COUNT(*) FILTER (WHERE ${ON_IT}) AS assigned, COUNT(*) FILTER (WHERE ${ON_IT} AND ${HAS_NEWS}) AS assignedUnread
       FROM tickets t WHERE t.closed_at IS NULL`,
    )
    .get(reader(me)) as object;
  return { ...mine, ...open };
}

const PAGE = 50;

/**
 * The ways to write a word. LIKE takes a-z in both cases, but é and É are different letters to it. So a word with such a
 * letter is looked for in small letters, in capitals, and with only a capital in front.
 */
function spellings(word: string): string[] {
  if (/^[\0-\x7f]*$/.test(word)) return [word];
  const small = word.toLowerCase();
  const [first = ""] = small;
  return [...new Set([small, small.toUpperCase(), first.toUpperCase() + small.slice(first.length)])];
}

/**
 * Closed tickets with all words of `q` in the title or the report, or with `q` as number ("12" or "#12"). `before` is a
 * place in the list, not a ticket: that can be open again or deleted by now.
 */
export function doneTickets(db: Db, me: SessionUser, q: string, before?: { closedAt: string; id: number }) {
  const patterns: Record<string, string> = {};
  const has = (text: string) => {
    const name = `text${Object.keys(patterns).length}`;
    patterns[name] = `%${text.replace(/[\\%_]/g, "\\$&")}%`;
    return `t.title LIKE :${name} ESCAPE '\\' OR t.body LIKE :${name} ESCAPE '\\'`;
  };
  const words = q.split(/\s+/).filter(Boolean).map((word) => `(${spellings(word).map(has).join(" OR ")})`);
  const list = summaries(
    db,
    me,
    `WHERE t.closed_at IS NOT NULL
       ${before ? "AND (t.closed_at, t.id) < (:closedAt, :id)" : ""}
       AND (t.id = :number OR ${words.join(" AND ") || "TRUE"})
     ORDER BY t.closed_at DESC, t.id DESC LIMIT ${PAGE + 1}`,
    { ...before, number: Number(/^#?(\d{1,15})$/.exec(q)?.[1] ?? 0), ...patterns },
  );
  return { tickets: list.slice(0, PAGE), more: list.length > PAGE };
}

/** The whole ticket, or undefined when there is none that `me` may see. */
export function readTicket(db: Db, me: SessionUser, id: number): Ticket | undefined {
  const row = findTicket(db, id);
  if (!row || !maySee(row, me)) return undefined;
  const [summary] = summaries(db, me, "WHERE t.id = :id", { id });
  const reporter = db.prepare("SELECT email, username, mail_refused AS refused, mail_bounced AS bounced FROM users WHERE id = ?").get(row.reporterId) as
    | { email: string | null; username: string; refused: string | null; bounced: string | null }
    | undefined;

  const rows = db
    .prepare("SELECT id, kind, author_id, body, event, created_at, mail FROM ticket_messages WHERE ticket_id = ? AND (internal = 0 OR ?) ORDER BY id")
    .all(id, Number(isStaff(me))) as { id: number; kind: Message["kind"]; author_id: number | null; body: string; event: string | null; created_at: string; mail: string | null }[];
  const files = db.prepare("SELECT id, name, type, size, width, height, message_id FROM attachments WHERE ticket_id = ? ORDER BY position").all(id) as unknown as ((Attachment | (MailFile & { type: "file" })) & { message_id: number | null })[];
  /** Pictures and other files apart: a page of an older version makes a picture of everything in `attachments`. */
  const filesOf = (messageId: number | null) => {
    const its = files.filter((f) => f.message_id === messageId);
    return {
      attachments: its.flatMap(({ message_id: _, ...file }) => (file.type === "file" ? [] : [file])),
      files: its.filter((f) => f.type === "file").map(({ id, name, size }) => ({ id, name, size })),
    };
  };

  const events = rows.map((r) => (r.event ? (JSON.parse(r.event) as StoredEvent) : null));
  const mails = [row, ...rows].map((r) => (r.mail ? (JSON.parse(r.mail) as StoredMail) : null));
  const person = peopleById(db, [...rows.map((r) => r.author_id), ...events.map((e) => e?.personId), ...mails.map((m) => m?.takenInBy)]);
  const viewMail = (mail: StoredMail | null | undefined): { mail?: ByMail } => {
    if (!mail) return {};
    const { takenInBy, ...rest } = mail;
    return { mail: { ...rest, ...(takenInBy !== undefined && isStaff(me) ? { takenInBy: person(takenInBy) } : {}) } };
  };
  const names = categoryNames(db);
  const view = ({ personId, categoryId, ...rest }: StoredEvent): TicketEvent => ({
    ...rest,
    ...(personId === undefined ? {} : { person: person(personId) }),
    ...(categoryId === undefined ? {} : { category: names.get(categoryId) }),
  });
  return {
    ...summary!,
    body: row.body,
    ...filesOf(null),
    ...viewMail(mails[0]),
    messages: rows.map((r, i) => ({
      id: r.id,
      kind: r.kind,
      author: person(r.author_id),
      body: r.body,
      createdAt: r.created_at,
      ...filesOf(r.id),
      ...viewMail(mails[i + 1]),
      ...(events[i] ? { event: view(events[i]) } : {}),
    })),
    ...(isStaff(me) ? { reporterReachable: !!reporter && ![null, reporter.refused, reporter.bounced].includes(mailAddress(reporter)) } : {}),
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

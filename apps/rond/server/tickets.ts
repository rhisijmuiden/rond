import { HttpError, isStaff, requireStaff, type Platform, type SessionUser } from "@rond/platform";
import type { FastifyInstance, FastifyRequest } from "fastify";
import * as z from "zod";
import { attachmentIds, type AttachmentStore } from "./attachments.js";
import { line, optionalText, rowId, text } from "./input.js";
import type { Outbox } from "./mail/outbox.js";
import { goesTo, staff, wantsMailAboutNew, type Person } from "./people.js";
import { maySee, refusal, type Status } from "./ticket-rules.js";
import { doneTickets, findTicket, helperIds, markSeen, myTickets, openTickets, readTicket, type EventType, type StoredEvent, type Ticket, type TicketRow } from "./ticket-view.js";

const MAX_REPORTS_PER_HOUR = 20;
/** How staff divide the work is not something the reporter hears about. */
const INTERNAL_EVENTS: EventType[] = ["help", "helpEnded", "urgent"];

type IdParam = { Params: { id: string } };

export function registerTickets(server: FastifyInstance, platform: Platform, attachments: AttachmentStore, outbox: Outbox) {
  const { db } = platform.ctx;
  const now = () => new Date().toISOString();

  // ---- parts of a change; always inside a transaction ----------------------

  const insertMessage = (ticketId: number, authorId: number | null, kind: "reply" | "note" | "event", internal: boolean, body: string, event: string | null) =>
    Number(
      db
        .prepare("INSERT INTO ticket_messages (ticket_id, author_id, kind, internal, body, event, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run(ticketId, authorId, kind, Number(internal), body, event, now()).lastInsertRowid,
    );
  const addMessage = (ticketId: number, authorId: number, kind: "reply" | "note", body: string, files: string[] = []) => {
    const id = insertMessage(ticketId, authorId, kind, kind === "note", body, null);
    attachments.claim(files, authorId, ticketId, id);
    return id;
  };
  /** Without an author when Rond does it itself. */
  const addEvent = (ticketId: number, authorId: number | null, event: StoredEvent) =>
    insertMessage(ticketId, authorId, "event", INTERNAL_EVENTS.includes(event.type), "", JSON.stringify(event));

  const setStatus = (ticketId: number, status: Status) => db.prepare("UPDATE tickets SET status = ? WHERE id = ?").run(status, ticketId);

  /** Who works on it. */
  const onIt = (t: TicketRow) => [...(t.assigneeId === null ? [] : [t.assigneeId]), ...helperIds(db, t.id)];
  /** Who hears about a ticket that nobody works on, and can take it. */
  const candidates = (t: { categoryId: number }) =>
    goesTo(db, t.categoryId)
      .map((p) => p.id)
      .filter((id) => wantsMailAboutNew(db, id));
  const onItOrCandidates = (t: TicketRow) => (onIt(t).length ? onIt(t) : candidates(t));

  const giveTo = (t: TicketRow, personId: number, by: SessionUser) => {
    const first = !db.prepare("SELECT 1 FROM ticket_messages WHERE ticket_id = ? AND event ->> 'type' IN ('taken', 'assigned')").get(t.id);
    db.prepare("UPDATE tickets SET assignee_id = ?, status = iif(status = 'new', 'busy', status) WHERE id = ?").run(personId, t.id);
    db.prepare("DELETE FROM ticket_helpers WHERE ticket_id = ? AND user_id = ?").run(t.id, personId);
    const event = addEvent(t.id, by.id, personId === by.id ? { type: "taken" } : { type: "assigned", personId });
    outbox.add(t.id, event, by.id, ["assigned", [personId]], ["taken", first ? [t.reporterId] : []]);
  };
  const release = (t: TicketRow, byId: number | null) => {
    db.prepare("UPDATE tickets SET assignee_id = NULL, status = 'new' WHERE id = ?").run(t.id);
    const event = addEvent(t.id, byId, { type: "released", personId: t.assigneeId });
    outbox.add(t.id, event, byId, ["returned", candidates(t)]);
  };
  const endHelp = (ticketId: number, personId: number, byId: number | null) => {
    const { changes } = db.prepare("DELETE FROM ticket_helpers WHERE ticket_id = ? AND user_id = ?").run(ticketId, personId);
    if (Number(changes) === 1) addEvent(ticketId, byId, { type: "helpEnded", personId });
  };

  const staffIds = () => new Set<number | null>(staff(db).map((p) => p.id));
  const mustBeStaff = (id: number) => {
    if (!staffIds().has(id)) throw new HttpError(400, "not_staff");
  };
  const mustBeOpenCategory = (id: number) => {
    if (!db.prepare("SELECT 1 FROM categories WHERE id = ? AND archived = 0").get(id)) throw new HttpError(400, "category_unknown");
  };

  // ---- people who lose their role ------------------------------------------

  /** Without a role nobody can have work: open tickets become free again, and categories lose that person. */
  const freeWork = () =>
    db.transaction(() => {
      const working = staffIds();
      db.prepare("DELETE FROM category_fixers WHERE user_id NOT IN (SELECT value FROM json_each(?))").run(JSON.stringify([...working]));
      const open = db.prepare("SELECT id FROM tickets WHERE closed_at IS NULL").all() as { id: number }[];
      for (const { id } of open) {
        for (const helper of helperIds(db, id)) if (!working.has(helper)) endHelp(id, helper, null);
        const ticket = findTicket(db, id)!;
        if (ticket.assigneeId !== null && !working.has(ticket.assigneeId)) release(ticket, null);
      }
    });
  platform.onPeopleChanged(freeWork);
  freeWork(); // roles can also change while Rond is not running

  // ---- reading ---------------------------------------------------------------

  server.get("/api/tickets/mine", async (req) => ({ tickets: myTickets(db, req.user!) }));

  server.get("/api/tickets", async (req) => {
    requireStaff(req);
    return { tickets: openTickets(db, req.user!) };
  });

  server.get("/api/tickets/done", async (req) => {
    requireStaff(req);
    const { q, before } = z.object({ q: z.string().default(""), before: z.literal("").or(z.coerce.number().int().positive()).optional() }).parse(req.query);
    return doneTickets(db, req.user!, q.trim().slice(0, 100), before || null);
  });

  server.get("/api/tickets/counts", async (req) => {
    const me = req.user!;
    const mineUnread = myTickets(db, me).filter((t) => t.unread).length;
    if (!isStaff(me)) return { mineUnread };
    const open = openTickets(db, me);
    const assigned = open.filter((t) => [t.assignee, ...t.helpers].some((p) => p?.id === me.id));
    return { mineUnread, open: open.length, free: open.filter((t) => !t.assignee).length, assigned: assigned.length, assignedUnread: assigned.filter((t) => t.unread).length };
  });

  /** The ticket as it is now, which then counts as read. */
  const show = (id: number, me: SessionUser): Ticket => {
    markSeen(db, id, me.id);
    return readTicket(db, me, id)!;
  };
  const visible = (req: FastifyRequest<IdParam>) => {
    const ticket = findTicket(db, Number(req.params.id));
    if (!ticket || !maySee(ticket, req.user!)) throw new HttpError(404, "not_found");
    return ticket;
  };

  server.get<IdParam>("/api/tickets/:id", async (req) => show(visible(req).id, req.user!));

  // ---- changing ----------------------------------------------------------------

  server.post("/api/tickets", async (req, reply): Promise<{ id: number; goesTo: Person[] }> => {
    const me = req.user!;
    const b = z.object({ categoryId: rowId, title: line(3, 120), body: text, attachmentIds }).parse(req.body);
    const id = db.transaction(() => {
      const hourAgo = new Date(Date.now() - 60 * 60_000).toISOString();
      const { n } = db.prepare("SELECT COUNT(*) AS n FROM tickets WHERE reporter_id = ? AND created_at > ?").get(me.id, hourAgo) as { n: number };
      if (n >= MAX_REPORTS_PER_HOUR) throw new HttpError(429, "too_many_tickets");
      mustBeOpenCategory(b.categoryId);
      const { lastInsertRowid } = db.prepare("INSERT INTO tickets (title, body, category_id, reporter_id, created_at) VALUES (?, ?, ?, ?, ?)").run(b.title, b.body, b.categoryId, me.id, now());
      const ticketId = Number(lastInsertRowid);
      attachments.claim(b.attachmentIds, me.id, ticketId, null);
      outbox.add(ticketId, null, me.id, ["new", candidates(b)]);
      return ticketId;
    });
    reply.status(201);
    return { id, goesTo: goesTo(db, b.categoryId) };
  });

  /**
   * Runs a change on a ticket that this person can see, in one transaction without an await. So two people who press the
   * same button at the same time cannot both win. Answers with the ticket after the change.
   */
  const change = (req: FastifyRequest<IdParam>, apply: (ticket: TicketRow, me: SessionUser) => void): Ticket =>
    db.transaction(() => {
      const ticket = visible(req);
      apply(ticket, req.user!);
      return show(ticket.id, req.user!);
    });
  const may = (action: Parameters<typeof refusal>[0], ticket: TicketRow, me: SessionUser) => {
    const no = refusal(action, ticket, me);
    if (no) throw no;
  };

  server.post<IdParam>("/api/tickets/:id/messages", async (req) =>
    change(req, (t, me) => {
      const b = z
        .object({ body: text, note: z.boolean().default(false), waiting: z.boolean().default(false), attachmentIds })
        .refine((v) => !(v.note && v.waiting), { path: ["waiting"], message: "note_is_not_a_question" })
        .parse(req.body);
      may(b.note ? "note" : b.waiting ? "ask" : "reply", t, me);
      const message = addMessage(t.id, me.id, b.note ? "note" : "reply", b.body, b.attachmentIds);
      if (b.note) return outbox.add(t.id, message, me.id, ["note", onIt(t)]);

      const byReporter = t.reporterId === me.id;
      if (b.waiting) setStatus(t.id, "waiting");
      else if (byReporter && t.status === "waiting") setStatus(t.id, t.assigneeId === null ? "new" : "busy");
      if (byReporter) outbox.add(t.id, message, me.id, ["answer", onItOrCandidates(t)]);
      else outbox.add(t.id, message, me.id, [b.waiting ? "question" : "reply", [t.reporterId]]);
    }),
  );

  server.post<IdParam>("/api/tickets/:id/take", async (req) =>
    change(req, (t, me) => {
      if (t.assigneeId === me.id && t.status !== "done") return; // pressed twice
      may("take", t, me);
      giveTo(t, me.id, me);
    }),
  );

  server.post<IdParam>("/api/tickets/:id/release", async (req) =>
    change(req, (t, me) => {
      may("release", t, me);
      release(t, me.id);
    }),
  );

  server.put<IdParam>("/api/tickets/:id/assignee", async (req) =>
    change(req, (t, me) => {
      may("assign", t, me);
      const { userId } = z.object({ userId: rowId.nullable() }).parse(req.body);
      if (userId === t.assigneeId) return;
      if (userId === null) return release(t, me.id);
      mustBeStaff(userId);
      giveTo(t, userId, me);
    }),
  );

  server.post<IdParam>("/api/tickets/:id/helpers", async (req) =>
    change(req, (t, me) => {
      may("help", t, me);
      const { userId, body } = z.object({ userId: rowId, body: optionalText }).parse(req.body);
      mustBeStaff(userId);
      const others = onIt(t);
      if (others.includes(userId)) throw new HttpError(409, "already_on_it");
      db.prepare("INSERT INTO ticket_helpers (ticket_id, user_id) VALUES (?, ?)").run(t.id, userId);
      const event = addEvent(t.id, me.id, { type: "help", personId: userId });
      const note = body ? addMessage(t.id, me.id, "note", body) : null;
      outbox.add(t.id, note ?? event, me.id, ["help", [userId]], ["note", note ? others : []]);
    }),
  );

  server.delete<{ Params: { id: string; userId: string } }>("/api/tickets/:id/helpers/:userId", async (req) =>
    change(req, (t, me) => {
      may("help", t, me);
      endHelp(t.id, Number(req.params.userId), me.id);
    }),
  );

  server.patch<IdParam>("/api/tickets/:id", async (req) =>
    change(req, (t, me) => {
      const b = z.object({ status: z.enum(["busy", "waiting"]).optional(), categoryId: rowId.optional(), urgent: z.boolean().optional() }).parse(req.body);
      // All of it or nothing, so first see whether everything is allowed.
      if (b.status !== undefined) may("status", t, me);
      if (b.categoryId !== undefined) may("category", t, me);
      if (b.urgent !== undefined) may("urgent", t, me);

      if (b.status !== undefined && b.status !== t.status) {
        setStatus(t.id, b.status);
        addEvent(t.id, me.id, { type: "status", status: b.status });
      }
      if (b.categoryId !== undefined && b.categoryId !== t.categoryId) {
        mustBeOpenCategory(b.categoryId);
        db.prepare("UPDATE tickets SET category_id = ? WHERE id = ?").run(b.categoryId, t.id);
        addEvent(t.id, me.id, { type: "category", categoryId: b.categoryId });
      }
      if (b.urgent !== undefined && b.urgent !== (t.urgent === 1)) {
        db.prepare("UPDATE tickets SET urgent = ? WHERE id = ?").run(Number(b.urgent), t.id);
        addEvent(t.id, me.id, { type: "urgent", urgent: b.urgent });
      }
    }),
  );

  server.post<IdParam>("/api/tickets/:id/close", async (req) =>
    change(req, (t, me) => {
      may("close", t, me);
      const { body } = z.object({ body: optionalText }).parse(req.body ?? {});
      const reply = body ? addMessage(t.id, me.id, "reply", body) : null;
      db.prepare("UPDATE tickets SET status = 'done', closed_at = ? WHERE id = ?").run(now(), t.id);
      const event = addEvent(t.id, me.id, { type: "closed" });
      // The reporter who closes it does not need mail about that, but whoever works on it should see the last reply.
      const byReporter = t.reporterId === me.id;
      outbox.add(t.id, reply ?? event, me.id, ["closed", byReporter ? [] : [t.reporterId]], ["answer", byReporter && reply ? onIt(t) : []]);
    }),
  );

  server.post<IdParam>("/api/tickets/:id/reopen", async (req) =>
    change(req, (t, me) => {
      may("reopen", t, me);
      const { body } = z.object({ body: text }).parse(req.body);
      // Somebody can have lost their role while the ticket was closed.
      const working = staffIds();
      const assigneeId = working.has(t.assigneeId) ? t.assigneeId : null;
      for (const id of helperIds(db, t.id)) if (!working.has(id)) db.prepare("DELETE FROM ticket_helpers WHERE ticket_id = ? AND user_id = ?").run(t.id, id);
      db.prepare("UPDATE tickets SET status = ?, assignee_id = ?, closed_at = NULL WHERE id = ?").run(assigneeId === null ? "new" : "busy", assigneeId, t.id);
      addEvent(t.id, me.id, { type: "reopened" });
      const reply = addMessage(t.id, me.id, "reply", body);
      outbox.add(t.id, reply, me.id, ["reopened", onItOrCandidates({ ...t, assigneeId })], ["reply", [t.reporterId]]);
    }),
  );

  server.delete<IdParam>("/api/tickets/:id", async (req) => {
    const files = db.transaction(() => {
      const t = visible(req);
      may("delete", t, req.user!);
      const ids = (db.prepare("SELECT id FROM attachments WHERE ticket_id = ?").all(t.id) as { id: string }[]).map((r) => r.id);
      db.prepare("DELETE FROM tickets WHERE id = ?").run(t.id);
      return ids;
    });
    attachments.removeFiles(files);
    return { ok: true };
  });
}

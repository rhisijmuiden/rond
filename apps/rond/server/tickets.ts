import { HttpError, hasRole, line, requireStaff, type Db, type Platform, type SessionUser } from "@rond/platform";
import type { FastifyInstance, FastifyRequest } from "fastify";
import * as z from "zod";
import { attachmentIds, type AttachmentStore } from "./attachments.js";
import { optionalText, rowId, text } from "./input.js";
import type { Mails } from "./mailbox/mails.js";
import type { Mailbox } from "./mailbox/state.js";
import { goesTo, staffIds, type Person } from "./people.js";
import { maySee, refusal } from "./ticket-rules.js";
import { doneTickets, findTicket, markSeen, myTickets, openTickets, readTicket, ticketCounts, type Ticket, type TicketRow } from "./ticket-view.js";
import type { TicketWork } from "./ticket-work.js";

type IdParam = { Params: { id: string } };

/** The routes: who may do it and with what input. What a change does is in ticket-work.ts, what people see in ticket-view.ts. */
export function registerTickets(server: FastifyInstance, platform: Platform, work: TicketWork, attachments: AttachmentStore, mailbox: Mailbox, mails: Mails) {
  const { db } = platform.ctx;
  const freeWork = () => db.transaction(() => work.freeWork());
  platform.onPeopleChanged(freeWork);
  freeWork(); // roles can also change while Rond is not running
  registerReading(server, db, mailbox, mails);
  registerChanges(server, db, work, attachments);
}

function visible(db: Db, req: FastifyRequest<IdParam>): TicketRow {
  const ticket = findTicket(db, Number(req.params.id));
  if (!ticket || !maySee(ticket, req.user!)) throw new HttpError(404, "not_found");
  return ticket;
}

/** The ticket as it is now, which then counts as read. */
function show(db: Db, id: number, me: SessionUser): Ticket {
  markSeen(db, id, me.id);
  return readTicket(db, me, id)!;
}

function registerReading(server: FastifyInstance, db: Db, mailbox: Mailbox, mails: Mails) {
  server.get("/api/tickets/mine", async (req) => {
    const { all } = z.object({ all: z.stringbool().default(false) }).parse(req.query);
    return myTickets(db, req.user!, all);
  });

  server.get("/api/tickets/counts", async (req) => ({
    ...ticketCounts(db, req.user!),
    // Once reading the mailbox was turned on: how many mails wait for an administrator.
    ...(hasRole(req.user!, "admin") && mailbox.choice.startAt ? { mailCheck: mails.waiting } : {}),
  }));

  server.get("/api/tickets", async (req) => {
    requireStaff(req);
    return { tickets: openTickets(db, req.user!) };
  });

  server.get("/api/tickets/done", async (req) => {
    requireStaff(req);
    const { q, before, beforeId } = z
      .object({ q: z.string().default(""), before: z.iso.datetime().optional(), beforeId: z.coerce.number().int().positive().optional() })
      .refine((v) => !v.before === !v.beforeId, { path: ["beforeId"], message: "before_needs_both" })
      .parse(req.query);
    return doneTickets(db, req.user!, q.trim().slice(0, 100), before && beforeId ? { closedAt: before, id: beforeId } : undefined);
  });

  server.get<IdParam>("/api/tickets/:id", async (req) => show(db, visible(db, req).id, req.user!));
}

function registerChanges(server: FastifyInstance, db: Db, work: TicketWork, attachments: AttachmentStore) {
  /**
   * Runs a change on a ticket that this person can see, in one transaction without an await. So two people who press the
   * same button at the same time cannot both win. Answers with the ticket after the change.
   */
  const change = (req: FastifyRequest<IdParam>, apply: (ticket: TicketRow, me: SessionUser) => void): Ticket =>
    db.transaction(() => {
      const ticket = visible(db, req);
      apply(ticket, req.user!);
      return show(db, ticket.id, req.user!);
    });
  const may = (action: Parameters<typeof refusal>[0], ticket: TicketRow, me: SessionUser) => {
    const no = refusal(action, ticket, me);
    if (no) throw no;
  };
  const mustBeStaff = (id: number) => {
    if (!staffIds(db).has(id)) throw new HttpError(400, "not_staff");
  };

  server.post("/api/tickets", async (req, reply): Promise<{ id: number; goesTo: Person[] }> => {
    const report = z.object({ categoryId: rowId, softwareId: rowId.nullable().default(null), title: line(3, 120), body: text, attachmentIds }).parse(req.body);
    const id = db.transaction(() => work.create(req.user!.id, report));
    reply.status(201);
    return { id, goesTo: goesTo(db, [req.user!.id])(report.categoryId) };
  });

  server.post<IdParam>("/api/tickets/:id/messages", async (req) =>
    change(req, (t, me) => {
      const message = z
        .object({ body: text, note: z.boolean().default(false), waiting: z.boolean().default(false), attachmentIds })
        .refine((v) => !(v.note && v.waiting), { path: ["waiting"], message: "note_is_not_a_question" })
        .parse(req.body);
      may(message.note ? "note" : message.waiting ? "ask" : "reply", t, me);
      work.write(t, me.id, message);
    }),
  );

  server.post<IdParam>("/api/tickets/:id/take", async (req) =>
    change(req, (t, me) => {
      if (t.assigneeId === me.id && t.status !== "done") return; // pressed twice
      may("take", t, me);
      work.giveTo(t, me.id, me.id);
    }),
  );

  server.post<IdParam>("/api/tickets/:id/release", async (req) =>
    change(req, (t, me) => {
      may("release", t, me);
      work.release(t, me.id);
    }),
  );

  server.put<IdParam>("/api/tickets/:id/assignee", async (req) =>
    change(req, (t, me) => {
      may("assign", t, me);
      const { userId } = z.object({ userId: rowId.nullable() }).parse(req.body);
      if (userId === t.assigneeId) return;
      if (userId === null) return work.release(t, me.id);
      mustBeStaff(userId);
      work.giveTo(t, userId, me.id);
    }),
  );

  server.post<IdParam>("/api/tickets/:id/helpers", async (req) =>
    change(req, (t, me) => {
      may("help", t, me);
      const { userId, body } = z.object({ userId: rowId, body: optionalText }).parse(req.body);
      mustBeStaff(userId);
      work.askHelp(t, userId, me.id, body);
    }),
  );

  server.delete<{ Params: { id: string; userId: string } }>("/api/tickets/:id/helpers/:userId", async (req) =>
    change(req, (t, me) => {
      may("help", t, me);
      work.endHelp(t.id, Number(req.params.userId), me.id);
    }),
  );

  server.patch<IdParam>("/api/tickets/:id", async (req) =>
    change(req, (t, me) => {
      const b = z.object({ status: z.enum(["busy", "waiting"]).optional(), categoryId: rowId.optional(), softwareId: rowId.nullable().optional(), urgent: z.boolean().optional() }).parse(req.body);
      // All of it or nothing, so first see whether everything is allowed.
      if (b.status !== undefined) may("status", t, me);
      if (b.categoryId !== undefined || b.softwareId !== undefined) may("category", t, me);
      if (b.urgent !== undefined) may("urgent", t, me);

      if (b.status !== undefined && b.status !== t.status) work.changeStatus(t, b.status, me.id);
      if (b.categoryId !== undefined && b.categoryId !== t.categoryId) work.move(t, b.categoryId, me.id);
      if (b.softwareId !== undefined && b.softwareId !== t.softwareId) work.setSoftware(t, b.softwareId);
      if (b.urgent !== undefined && b.urgent !== (t.urgent === 1)) work.setUrgent(t, b.urgent, me.id);
    }),
  );

  server.post<IdParam>("/api/tickets/:id/close", async (req) =>
    change(req, (t, me) => {
      const words = z
        .object({ body: optionalText, attachmentIds })
        .refine((v) => v.body || v.attachmentIds.length === 0, { path: ["body"], message: "pictures_need_a_text" })
        .parse(req.body ?? {});
      if (work.didJust("closed", t, me.id, words)) return;
      may("close", t, me);
      work.close(t, me.id, words);
    }),
  );

  server.post<IdParam>("/api/tickets/:id/reopen", async (req) =>
    change(req, (t, me) => {
      const words = z.object({ body: text, attachmentIds }).parse(req.body);
      if (work.didJust("reopened", t, me.id, words)) return;
      may("reopen", t, me);
      work.reopen(t, me.id, words);
    }),
  );

  server.delete<IdParam>("/api/tickets/:id", async (req) => {
    const files = db.transaction(() => {
      const t = visible(db, req);
      may("delete", t, req.user!);
      return work.remove(t.id);
    });
    attachments.removeFiles(files);
    return { ok: true };
  });
}

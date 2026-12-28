import { HttpError, hasRole, line, requireRole, type Platform, type SessionUser } from "@rond/platform";
import type { FastifyInstance, FastifyRequest } from "fastify";
import * as z from "zod";
import { KINDS, type Can, type Project, type ProjectRow, type Subtask } from "../../shared/projects/contract.js";
import { COLUMNS } from "../../shared/projects/places.js";
import { clean, rowId, rowIds, text } from "../input.js";
import { VOTE, logChanges } from "../log.js";
import { refusal } from "./rules.js";
import { board, countNews, findProject, finished, markSeen, readProject } from "./view.js";
import type { ProjectWork } from "./work.js";

type IdParam = { Params: { id: string } };
type SubtaskParam = { Params: { id: string; sid: string } };

const name = line(1, 90);
const about = z.string().transform(clean).pipe(z.string().max(500));
/** For what an idea becomes. */
export { about as projectAbout, name as projectName };
const day = z.string().nullable(); // what is wrong with a day is said in words of its own: days_invalid
const after = rowId.nullable();

/** The routes: who may do it and with what input. What a change does is in work.ts, what people see in view.ts. */
export function registerProjects(server: FastifyInstance, platform: Platform, work: ProjectWork) {
  const { db } = platform.ctx;
  const freeWork = () => db.transaction(() => work.freeWork());
  platform.onPeopleChanged(freeWork);
  freeWork(); // roles can also change while Rond is not running
  logChanges(server, platform, "the projects");

  const visible = (req: FastifyRequest<IdParam>): ProjectRow => {
    const project = findProject(db, req.user!, Number(req.params.id));
    if (!project) throw new HttpError(404, "not_found");
    return project;
  };
  const may = (action: keyof Can, project: ProjectRow, me: SessionUser, whenDone?: boolean) => {
    const no = refusal(action, project, me, whenDone);
    if (no) throw no;
  };
  /**
   * Runs a change on a project that this person can see, in one transaction without an await. First whether they see it,
   * then whether they may, and only then what they sent: so no answer tells that a hidden project exists.
   */
  const change = (req: FastifyRequest<IdParam>, action: keyof Can | null, apply: (project: ProjectRow, me: SessionUser) => void, whenDone?: boolean): Project =>
    db.transaction(() => {
      const [project, me] = [visible(req), req.user!];
      if (action) may(action, project, me, whenDone);
      apply(project, me);
      return readProject(db, me, project.id)!;
    });

  // ---- reading -------------------------------------------------------------

  server.get("/api/projects", async (req) => ({ projects: board(db, req.user!) }));
  server.get("/api/projects/done", async (req) => ({ projects: finished(db, req.user!) }));
  server.get("/api/projects/counts", async (req) => ({ news: countNews(db, req.user!) }));
  server.get<IdParam>("/api/projects/:id", async (req) => {
    const { id } = visible(req);
    markSeen(db, id, req.user!.id);
    return readProject(db, req.user!, id)!;
  });

  // ---- the project ---------------------------------------------------------

  server.post("/api/projects", async (req, reply) => {
    requireRole(req, "lead");
    const wanted = z.strictObject({ name, column: z.enum(COLUMNS), hidden: z.boolean() }).parse(req.body);
    const { id, isNew } = db.transaction(() => work.create(req.user!.id, wanted));
    if (isNew) reply.status(201);
    return readProject(db, req.user!, id)!;
  });

  server.patch<IdParam>("/api/projects/:id", async (req) =>
    change(req, "lead", (p, me) => {
      const { join = [], leave = [], ...fields } = z.strictObject({ name, about, hidden: z.boolean(), join: rowIds, leave: rowIds }).partial().parse(req.body);
      work.change(p, fields);
      for (const id of leave) work.leave(p.id, id);
      for (const id of join) work.join(p, id, me.id);
    }),
  );

  server.put<IdParam>("/api/projects/:id/place", async (req) =>
    db.transaction(() => {
      const me = req.user!;
      if (!hasRole(me, "lead")) may("lead", visible(req), me, true);
      const move = z.strictObject({ column: z.enum(COLUMNS), after }).parse(req.body);
      // Somebody else can have just deleted it or finished it. That is no mistake of who moves it.
      work.move({ id: Number(req.params.id), ...move });
      return { projects: board(db, me) };
    }),
  );

  server.put<IdParam>("/api/projects/:id/days", async (req) =>
    change(req, "lead", (p) => {
      const { along, ...days } = z.strictObject({ start: day, end: day, along: z.boolean().default(false) }).parse(req.body);
      work.plan(p, days, along);
    }),
  );

  const words = z.strictObject({ body: text, staffOnly: z.boolean().default(false) });
  server.put<IdParam>("/api/projects/:id/done", async (req) =>
    change(
      req,
      "lead",
      (p, me) => {
        const { done, body, staffOnly } = words.partial({ body: true }).extend({ done: z.boolean() }).parse(req.body);
        if (done) work.finish(p, me.id, body === undefined ? undefined : { body, staffOnly });
        else work.bringBack(p);
      },
      true,
    ),
  );

  server.delete<IdParam>("/api/projects/:id", async (req) =>
    db.transaction(() => {
      const project = visible(req);
      may("erase", project, req.user!, true);
      work.remove(project.id);
      return { ok: true };
    }),
  );

  // ---- what everybody can do -----------------------------------------------

  server.put<IdParam>("/api/projects/:id/vote", VOTE, async (req) => change(req, "vote", (p, me) => work.vote(p.id, me.id, z.strictObject({ on: z.boolean() }).parse(req.body).on)));
  server.post<IdParam>("/api/projects/:id/comments", async (req) => change(req, null, (p, me) => work.say(p, me.id, words.parse(req.body))));
  server.delete<{ Params: { id: string; cid: string } }>("/api/projects/:id/comments/:cid", async (req) => change(req, null, (p, me) => work.unsay(p.id, Number(req.params.cid), me, p.can.erase)));
  server.post<IdParam>("/api/projects/:id/leave", async (req) => change(req, "leave", (p, me) => work.leave(p.id, me.id)));

  // ---- subtasks ------------------------------------------------------------

  const subtaskOf = (p: ProjectRow, req: FastifyRequest<SubtaskParam>): Subtask => {
    const subtask = p.subtasks.find((s) => s.id === Number(req.params.sid));
    if (!subtask) throw new HttpError(404, "not_found");
    return subtask;
  };
  /** Who does it and whether it is done come from the ticket. */
  const withoutTicket = (s: Subtask) => {
    if (s.ticket) throw new HttpError(409, "subtask_has_ticket");
  };

  server.post<IdParam>("/api/projects/:id/subtasks", async (req) =>
    change(req, "change", (p, me) => work.addSubtask(p, me.id, z.strictObject({ name, kind: z.enum(KINDS).default("task"), ticketId: rowId.optional() }).parse(req.body))),
  );

  server.patch<SubtaskParam>("/api/projects/:id/subtasks/:sid", async (req) =>
    change(req, "change", (p, me) => {
      const s = subtaskOf(p, req);
      const { personId, start = s.start, end = s.end, ...fields } = z.strictObject({ name, kind: z.enum(KINDS), personId: rowId.nullable(), start: day, end: day }).partial().parse(req.body);
      work.changeSubtask(s.id, { ...s, ...fields });
      if (start !== s.start || end !== s.end) work.setDays(s.id, { start, end });
      if (personId === undefined) return;
      withoutTicket(s);
      if (personId === (s.person?.id ?? null)) return;
      if (!p.can.lead && personId !== null && personId !== me.id) throw new HttpError(403, "forbidden");
      work.give(p.id, s.id, personId, me.id);
    }),
  );

  server.put<SubtaskParam>("/api/projects/:id/subtasks/:sid/done", async (req) =>
    change(req, "tick", (p) => {
      const s = subtaskOf(p, req);
      const { done } = z.strictObject({ done: z.boolean() }).parse(req.body);
      withoutTicket(s);
      work.tick(s, done);
    }),
  );

  server.post<SubtaskParam>("/api/projects/:id/subtasks/:sid/take", async (req) =>
    change(req, "tick", (p, me) => {
      const s = subtaskOf(p, req);
      withoutTicket(s);
      if (s.person?.id === me.id) return; // pressed twice
      // Somebody can also have done it without a name on it.
      if (s.person || s.done) throw new HttpError(409, "subtask_taken");
      work.give(p.id, s.id, me.id, me.id);
    }),
  );

  server.put<SubtaskParam>("/api/projects/:id/subtasks/:sid/place", async (req) =>
    change(req, "change", (p) => {
      const s = subtaskOf(p, req);
      work.moveSubtask(p, s.id, z.strictObject({ after }).parse(req.body).after);
    }),
  );

  /** Gone already: then there is nothing to do. */
  server.delete<SubtaskParam>("/api/projects/:id/subtasks/:sid", async (req) => change(req, "change", (p) => work.removeSubtask(p.id, Number(req.params.sid))));
}

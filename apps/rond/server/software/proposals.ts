import { HttpError, line, requireStaff, type Platform, type SessionUser } from "@rond/platform";
import type { FastifyInstance, FastifyRequest } from "fastify";
import * as z from "zod";
import { COLUMNS } from "../../shared/projects/places.js";
import { MAX, PROPOSALS, type Proposal, type ProposalCan } from "../../shared/software/contract.js";
import { attachmentIds, type AttachmentStore } from "../attachments.js";
import { clean, rowId, text } from "../input.js";
import { VOTE } from "../log.js";
import { projectAbout, projectName } from "../projects/routes.js";
import { refusal } from "./rules.js";
import { countNews, decidedProposals, markSeen, openProposals, readProposal } from "./view.js";
import type { ProposalWork } from "./work.js";

type IdParam = { Params: { id: string } };

const words = (min: number, max: number) => z.string().transform(clean).pipe(z.string().min(min).max(max));
const idea = z.strictObject({ title: line(3, MAX.title), why: words(1, MAX.why), softwareId: rowId.nullable(), attachmentIds: attachmentIds.unwrap() });
/** What the plan is. An idea has none. */
const fields = { idea, plan: idea.extend({ what: words(1, MAX.what) }) };
const forNew = { softwareId: rowId.nullable().default(null), attachmentIds };
/** A plan is there to pick what comes first, so nobody votes against one. */
const votes = { idea: z.enum(["up", "down"]), plan: z.enum(["up"]) };

/** The routes of ideas and plans: who may do it and with what input. What a change does is in work.ts, what people see in view.ts. */
export function registerProposals(server: FastifyInstance, { ctx: { db } }: Platform, work: ProposalWork, attachments: AttachmentStore) {
  const find = (req: FastifyRequest<IdParam>): Proposal => {
    const proposal = readProposal(db, req.user!, Number(req.params.id));
    if (!proposal) throw new HttpError(404, "not_found");
    return proposal;
  };
  const may = (action: keyof ProposalCan, proposal: Proposal, me: SessionUser) => {
    const no = refusal(action, proposal, me);
    if (no) throw no;
  };
  /**
   * Runs a change in one transaction without an await: first whether this person may, and only then what they sent. `apply`
   * can give pictures that are gone. Their files go once that is sure.
   */
  const change = (req: FastifyRequest<IdParam>, action: keyof ProposalCan | null, apply: (proposal: Proposal, me: SessionUser) => string[] | void): Proposal => {
    const { after, gone } = db.transaction(() => {
      const [proposal, me] = [find(req), req.user!];
      if (action) may(action, proposal, me);
      const gone = apply(proposal, me) ?? [];
      return { after: find(req), gone };
    });
    attachments.removeFiles(gone);
    return after;
  };

  server.get("/api/proposals", async (req) => ({ proposals: openProposals(db, req.user!) }));
  server.get("/api/proposals/decided", async (req) => ({ proposals: decidedProposals(db, req.user!) }));
  server.get("/api/proposals/counts", async (req) => ({ news: countNews(db, req.user!) }));
  server.get<IdParam>("/api/proposals/:id", async (req) => {
    markSeen(db, find(req).id, req.user!.id);
    return find(req);
  });

  server.post("/api/proposals", async (req, reply) => {
    const { kind } = z.object({ kind: z.enum(PROPOSALS) }).parse(req.body);
    if (kind === "plan") requireStaff(req);
    const { kind: _, ...given } = fields[kind].extend({ kind: z.literal(kind), ...forNew }).parse(req.body);
    const { id, isNew } = db.transaction(() => work.create(req.user!.id, kind, { what: "", ...given }));
    if (isNew) reply.status(201);
    return readProposal(db, req.user!, id)!;
  });

  server.patch<IdParam>("/api/proposals/:id", async (req) => change(req, "change", (p, me) => work.change(p, me.id, fields[p.kind].partial().parse(req.body))));
  server.put<IdParam>("/api/proposals/:id/vote", VOTE, async (req) => change(req, "vote", (p, me) => work.vote(p.id, me.id, z.strictObject({ vote: votes[p.kind].nullable() }).parse(req.body).vote)));

  server.post<IdParam>("/api/proposals/:id/comments", async (req) => change(req, null, (p, me) => work.say(p.id, me.id, z.strictObject({ body: text }).parse(req.body).body)));
  server.delete<{ Params: { id: string; cid: string } }>("/api/proposals/:id/comments/:cid", async (req) => change(req, null, (p, me) => work.unsay(p.id, Number(req.params.cid), me, p.can.erase)));

  const version = z.string().max(64); // of what this lead had on the screen
  const answer = (min: number) => words(min, MAX.answer);
  const approval = z.strictObject({ name: projectName, about: projectAbout, column: z.enum(COLUMNS), answer: answer(0).default(""), version });
  server.post<IdParam>("/api/proposals/:id/approve", async (req) => change(req, "decide", (p, me) => work.approve(p, me.id, approval.parse(req.body))));
  server.post<IdParam>("/api/proposals/:id/decline", async (req) => change(req, "decide", (p, me) => work.decline(p, me.id, z.strictObject({ answer: answer(1), version }).parse(req.body))));
  server.post<IdParam>("/api/proposals/:id/reopen", async (req) => change(req, "decide", (p) => work.reopen(p)));

  server.delete<IdParam>("/api/proposals/:id", async (req) => {
    const gone = db.transaction(() => {
      const proposal = find(req);
      may("remove", proposal, req.user!);
      return work.remove(proposal.id);
    });
    attachments.removeFiles(gone);
    return { ok: true };
  });
}

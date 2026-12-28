import { HttpError, type Db, type SessionUser } from "@rond/platform";
import type { Column } from "../../shared/projects/places.js";
import type { Proposal, ProposalKind } from "../../shared/software/contract.js";
import type { AttachmentStore } from "../attachments.js";
import { notTooManyComments } from "../comments.js";
import type { Outbox } from "../mail/outbox.js";
import { AGAIN_MINUTES, minutesAgo, now } from "../moments.js";
import { staffIds } from "../people.js";
import type { ProjectWork } from "../projects/work.js";
import { mustBeInUse } from "./names.js";

/** Of somebody without a role. */
const MAX_IDEAS_PER_HOUR = 10;
/** Every open one is in the list of everybody. */
const MAX_OPEN_IDEAS = 50;

export interface Words {
  title: string;
  why: string;
  /** "" for an idea. */
  what: string;
  softwareId: number | null;
  /** In the order in which they are shown. */
  attachmentIds: string[];
}

/**
 * What a change does to an idea or a plan. Always call it in a transaction. Whether this person may do it is decided before
 * that, in rules.ts. What gives ids of pictures has deleted those: take the files away after the transaction.
 */
export class ProposalWork {
  constructor(private db: Db, private projects: ProjectWork, private attachments: AttachmentStore, private outbox: Outbox) {}

  /** `isNew` false: it is there already, because the same came in before. */
  create(byId: number, kind: ProposalKind, words: Words): { id: number; isNew: boolean } {
    const earlier = this.db
      .prepare("SELECT id FROM proposals WHERE author_id = ? AND kind = ? AND title = ? AND why = ? AND state = 'open' AND created_at > ?")
      .get(byId, kind, words.title, words.why, minutesAgo(AGAIN_MINUTES)) as { id: number } | undefined;
    if (earlier) return { id: earlier.id, isNew: false };
    const { n, open } = this.db
      .prepare("SELECT COUNT(*) FILTER (WHERE created_at > ?) AS n, COUNT(*) FILTER (WHERE state = 'open') AS open FROM proposals WHERE author_id = ?")
      .get(minutesAgo(60), byId) as { n: number; open: number };
    if ((n >= MAX_IDEAS_PER_HOUR || open >= MAX_OPEN_IDEAS) && !staffIds(this.db).has(byId)) throw new HttpError(429, "too_many_ideas");
    if (words.softwareId !== null) mustBeInUse(this.db, words.softwareId);
    const { lastInsertRowid } = this.db
      .prepare("INSERT INTO proposals (kind, title, software_id, author_id, created_at, why, what) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(kind, words.title, words.softwareId, byId, now(), words.why, words.what);
    const id = Number(lastInsertRowid);
    this.setPictures(id, byId, words.attachmentIds);
    return { id, isNew: true };
  }

  change(p: Proposal, byId: number, given: Partial<Words>): string[] {
    const was = p.software?.id ?? null;
    const { title = p.title, why = p.why, what = p.what, softwareId = was, attachmentIds } = given;
    if (softwareId !== null && softwareId !== was) mustBeInUse(this.db, softwareId);
    this.db.prepare("UPDATE proposals SET title = ?, why = ?, what = ?, software_id = ? WHERE id = ?").run(title, why, what, softwareId, p.id);
    return attachmentIds ? this.setPictures(p.id, byId, attachmentIds) : [];
  }

  vote(id: number, userId: number, vote: "up" | "down" | null) {
    if (vote === null) this.db.prepare("DELETE FROM proposal_votes WHERE proposal_id = ? AND user_id = ?").run(id, userId);
    else this.db.prepare("INSERT INTO proposal_votes (proposal_id, user_id, up) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET up = excluded.up").run(id, userId, Number(vote === "up"));
  }

  /** Sent twice, because an answer got lost: then it is the last thing that was said. "Yes" to a second question is not. */
  say(id: number, byId: number, body: string) {
    const last = this.db.prepare("SELECT author_id AS authorId, body, created_at AS at FROM proposal_comments WHERE proposal_id = ? ORDER BY id DESC LIMIT 1").get(id) as
      | { authorId: number | null; body: string; at: string }
      | undefined;
    if (last?.authorId === byId && last.body === body && last.at > minutesAgo(AGAIN_MINUTES)) return;
    notTooManyComments(this.db, byId);
    this.db.prepare("INSERT INTO proposal_comments (proposal_id, author_id, created_at, body) VALUES (?, ?, ?, ?)").run(id, byId, now(), body);
  }
  /** One that is not there is gone already. */
  unsay(id: number, commentId: number, me: SessionUser, erase: boolean) {
    const comment = this.db.prepare("SELECT author_id AS authorId FROM proposal_comments WHERE id = ? AND proposal_id = ?").get(commentId, id) as { authorId: number | null } | undefined;
    if (!comment) return;
    if (comment.authorId !== me.id && !erase) throw new HttpError(403, "forbidden");
    this.db.prepare("DELETE FROM proposal_comments WHERE id = ?").run(commentId);
  }

  /** It goes on the board. Another lead can have been first: then it stays as it is, and there is no second project. */
  approve(p: Proposal, byId: number, { answer, version, ...project }: { name: string; about: string; column: Column; answer: string; version: string }) {
    if (p.state === "approved") return;
    if (p.state === "declined") throw new HttpError(409, "proposal_decided");
    this.mustBeSeen(p, version);
    const projectId = this.projects.make(byId, { ...project, hidden: false });
    this.db.prepare("INSERT INTO project_votes (project_id, user_id) SELECT ?, user_id FROM proposal_votes WHERE proposal_id = ? AND up = 1").run(projectId, p.id);
    this.decide(p, byId, "approved", answer, projectId);
  }
  decline(p: Proposal, byId: number, { answer, version }: { answer: string; version: string }) {
    if (p.state === "declined") return;
    if (p.state === "approved") throw new HttpError(409, "proposal_decided");
    this.mustBeSeen(p, version);
    this.decide(p, byId, "declined", answer, null);
  }
  /** What was approved is on the board, so that stays. */
  reopen(p: Proposal) {
    if (p.state === "approved") throw new HttpError(409, "proposal_decided");
    this.db.prepare("UPDATE proposals SET state = 'open', decided_at = NULL, decided_by = NULL, answer = '' WHERE id = ?").run(p.id);
  }

  remove(id: number): string[] {
    const gone = this.pictureIds(id);
    this.db.prepare("DELETE FROM proposals WHERE id = ?").run(id);
    return this.deletePictures(gone);
  }

  // ---- parts ---------------------------------------------------------------

  /** Its author can have changed it while a lead was reading. */
  private mustBeSeen(p: Proposal, version: string) {
    if (version !== p.version) throw new HttpError(409, "proposal_changed");
  }
  private decide(p: Proposal, byId: number, state: "approved" | "declined", answer: string, projectId: number | null) {
    this.db.prepare("UPDATE proposals SET state = ?, decided_at = ?, decided_by = ?, answer = ?, project_id = ? WHERE id = ?").run(state, now(), byId, answer, projectId, p.id);
    if (p.author && p.author.id !== byId) this.outbox.addLater("proposal", p.id, p.author.id);
  }

  private pictureIds(id: number) {
    return (this.db.prepare("SELECT attachment_id AS id FROM proposal_pictures WHERE proposal_id = ?").all(id) as { id: string }[]).map((p) => p.id);
  }
  /** Only free uploads of who changes it, and what is in it already: that can be from somebody else. */
  private setPictures(id: number, byId: number, ids: string[]): string[] {
    const had = this.pictureIds(id);
    if (new Set(ids).size !== ids.length || !ids.every((one) => had.includes(one) || this.attachments.isFreePicture(one, byId))) throw new HttpError(400, "attachment_unknown");
    this.db.prepare("DELETE FROM proposal_pictures WHERE proposal_id = ?").run(id);
    ids.forEach((one, position) => this.db.prepare("INSERT INTO proposal_pictures (attachment_id, proposal_id, position) VALUES (?, ?, ?)").run(one, id, position));
    return this.deletePictures(had.filter((one) => !ids.includes(one)));
  }
  private deletePictures(ids: string[]) {
    for (const id of ids) this.db.prepare("DELETE FROM attachments WHERE id = ?").run(id);
    return ids;
  }
}

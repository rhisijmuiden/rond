import { hasRole, type Db, type SessionUser } from "@rond/platform";
import { createHash } from "node:crypto";
import type { Comment } from "../../shared/projects/contract.js";
import type { Decision, Picture, Proposal, ProposalKind, ProposalRow } from "../../shared/software/contract.js";
import { peopleById } from "../people.js";
import { maySee } from "../projects/rules.js";
import { softwareNames } from "./names.js";
import { can } from "./rules.js";

/** What somebody gets to see of ideas and plans. The types are those of shared/software/contract.ts. */

const LAST_DECIDED = 20;

interface Row {
  id: number;
  kind: ProposalKind;
  title: string;
  why: string;
  software_id: number | null;
  author_id: number | null;
  created_at: string;
  state: Decision;
  decided_at: string | null;
  answer: string;
  project_id: number | null;
  project_name: string;
  project_hidden: number;
  comments: number;
  up: number;
  down: number;
  /** 1, 0 or null: how :me voted. */
  mine: number | null;
  /** Somebody else said something since :me last opened it. */
  unread: number;
  wrote: number;
  /** Somebody else decided since :me last opened it. */
  decided: number;
  opened: number;
}

const COMMENTS = "FROM proposal_comments c WHERE c.proposal_id = p.id";
const VOTES = "FROM proposal_votes v WHERE v.proposal_id = p.id";
const SELECT = `
  SELECT p.id, p.kind, p.title, p.why, p.software_id, p.author_id, p.created_at, p.state, p.decided_at, p.answer,
    p.project_id, j.name AS project_name, j.hidden AS project_hidden,
    (SELECT COUNT(*) ${COMMENTS}) AS comments,
    (SELECT COUNT(*) ${VOTES} AND v.up = 1) AS up,
    (SELECT COUNT(*) ${VOTES} AND v.up = 0) AS down,
    (SELECT v.up ${VOTES} AND v.user_id = :me) AS mine,
    EXISTS (SELECT 1 ${COMMENTS} AND c.author_id IS NOT :me AND c.id > COALESCE(s.comment_id, 0)) AS unread,
    EXISTS (SELECT 1 ${COMMENTS} AND c.author_id = :me) AS wrote,
    p.decided_at IS NOT NULL AND p.decided_by IS NOT :me AND p.decided_at > COALESCE(s.at, '') AS decided,
    s.user_id IS NOT NULL AS opened
  FROM proposals p LEFT JOIN projects j ON j.id = p.project_id LEFT JOIN proposal_seen s ON s.proposal_id = p.id AND s.user_id = :me`;

type PictureRow = Picture & { proposalId: number };
const picturesOf = (db: Db, ids: number[]) =>
  db
    .prepare(
      `SELECT p.proposal_id AS proposalId, a.id, a.name, a.width, a.height FROM proposal_pictures p JOIN attachments a ON a.id = p.attachment_id
         WHERE p.proposal_id IN (SELECT value FROM json_each(?)) ORDER BY p.position`,
    )
    .all(JSON.stringify(ids)) as unknown as PictureRow[];
const onlyPicture = ({ id, name, width, height }: Picture): Picture => ({ id, name, width, height });

function view(db: Db, me: SessionUser, rest: string, params: Record<string, number> = {}): ProposalRow[] {
  const rows = db.prepare(`${SELECT} ${rest}`).all({ me: me.id, ...params }) as unknown as Row[];
  const person = peopleById(db, rows.map((p) => p.author_id));
  const software = softwareNames(db);
  const pictures = new Map<number, PictureRow>();
  for (const one of picturesOf(db, rows.map((p) => p.id))) if (!pictures.has(one.proposalId)) pictures.set(one.proposalId, one);
  return rows.map((p) => {
    const author = person(p.author_id);
    const picture = pictures.get(p.id);
    const isAuthor = p.author_id === me.id;
    const toDecide = p.kind === "idea" && p.state === "open" && !isAuthor && !p.opened && hasRole(me, "lead");
    return {
      id: p.id,
      kind: p.kind,
      title: p.title,
      why: p.why,
      software: software(p.software_id),
      author,
      createdAt: p.created_at,
      picture: picture ? onlyPicture(picture) : null,
      up: p.up,
      down: p.down,
      mine: p.mine === null ? null : p.mine === 1 ? "up" : "down",
      comments: p.comments,
      news: (p.unread === 1 && (isAuthor || p.wrote === 1)) || (isAuthor && p.decided === 1) || toDecide,
      state: p.state,
      decidedAt: p.decided_at,
      answer: p.answer,
      // It can have been hidden later. That looks the same as one that was deleted.
      project: p.project_id !== null && maySee(me, { hidden: p.project_hidden === 1 }) ? { id: p.project_id, name: p.project_name } : null,
      can: can(me, { kind: p.kind, state: p.state, author }),
    };
  });
}

/** Newest first. */
export const openProposals = (db: Db, me: SessionUser) => view(db, me, "WHERE p.state = 'open' ORDER BY p.id DESC");
/** Last one first. */
export const decidedProposals = (db: Db, me: SessionUser) => view(db, me, `WHERE p.state != 'open' ORDER BY p.decided_at DESC, p.id DESC LIMIT ${LAST_DECIDED}`);
/** Only what is in the lists: a mark in the menu that nobody can find would never go away. */
export const countNews = (db: Db, me: SessionUser) => [...openProposals(db, me), ...decidedProposals(db, me)].filter((p) => p.news).length;

const findProposal = (db: Db, me: SessionUser, id: number): ProposalRow | undefined => view(db, me, "WHERE p.id = :id", { id })[0];

/** All of it: whoever writes both texts could find two with the same start, and change one for the other while a lead reads. */
export const versionOf = ({ title, why, what, software, pictures }: Pick<Proposal, "title" | "why" | "what" | "software" | "pictures">) =>
  createHash("sha256").update(JSON.stringify([title, why, what, software?.id, pictures.map((one) => one.id)])).digest("hex");

export function readProposal(db: Db, me: SessionUser, id: number): Proposal | undefined {
  const proposal = findProposal(db, me, id);
  if (!proposal) return undefined;
  const { what } = db.prepare("SELECT what FROM proposals WHERE id = ?").get(id) as { what: string };
  const rows = db.prepare("SELECT id, author_id, created_at, body FROM proposal_comments WHERE proposal_id = ? ORDER BY id").all(id) as { id: number; author_id: number | null; created_at: string; body: string }[];
  const person = peopleById(db, rows.map((c) => c.author_id));
  const pictures = picturesOf(db, [id]).map(onlyPicture);
  const { title, why, software } = proposal;
  return {
    ...proposal,
    what,
    version: versionOf({ title, why, what, software, pictures }),
    pictures,
    comments: rows.map((c): Comment => ({ id: c.id, author: person(c.author_id), at: c.created_at, body: c.body })),
  };
}

/** Everything in it up to now is no longer new for this person. An open page asks twice a minute, so it only writes when something is new. */
export function markSeen(db: Db, proposalId: number, userId: number) {
  db.prepare(
    `INSERT INTO proposal_seen (proposal_id, user_id, comment_id, at)
       SELECT :proposal, :user, COALESCE(MAX(id), 0), :now FROM proposal_comments WHERE proposal_id = :proposal
       ON CONFLICT DO UPDATE SET comment_id = excluded.comment_id, at = excluded.at
         WHERE comment_id < excluded.comment_id OR at < (SELECT decided_at FROM proposals WHERE id = :proposal)`,
  ).run({ proposal: proposalId, user: userId, now: new Date().toISOString() });
}

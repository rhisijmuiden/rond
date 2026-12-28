import { hasRole, isStaff, type Db, type SessionUser } from "@rond/platform";
import type { Comment, Kind, Project, ProjectRow, Subtask } from "../../shared/projects/contract.js";
import { COLUMNS, type Column } from "../../shared/projects/places.js";
import type { ProposalKind } from "../../shared/software/contract.js";
import { peopleById, type Person } from "../people.js";
import type { Status } from "../ticket-rules.js";
import { can, maySee } from "./rules.js";

/** What somebody gets to see of projects. The types are those of shared/projects/contract.ts. */

/** How many finished projects somebody without a role gets. */
const LAST_DONE = 5;

interface Row {
  id: number;
  name: string;
  about: string;
  column_name: Column;
  hidden: number;
  start_day: string | null;
  end_day: string | null;
  done_at: string | null;
  comments: number;
  votes: number;
  voted: number;
  /** Somebody else said something since :me last opened it. */
  unread: number;
  wrote: number;
  /** Somebody else put :me on it, and :me did not open it since. */
  invited: number;
  proposal_id: number | null;
  proposal_kind: ProposalKind;
  proposal_author: number | null;
}
interface SubtaskRow {
  id: number;
  project_id: number;
  name: string;
  kind: Kind;
  start_day: string | null;
  end_day: string | null;
  person_id: number | null;
  done_at: string | null;
  ticket_id: number | null;
  status: Status | null;
}

/**
 * :staff decides whether what was said in a hidden project exists, also for a count and for what is new. A hidden project
 * is left out before anything in it is counted: that takes time, and the time would tell that it is there. maySee() decides.
 */
const COMMENTS = "FROM project_comments c WHERE c.project_id = p.id AND (c.staff_only = 0 OR :staff)";
const SELECT = `
  SELECT p.id, p.name, p.about, p.column_name, p.hidden, p.start_day, p.end_day, p.done_at,
    (SELECT COUNT(*) ${COMMENTS}) AS comments,
    (SELECT COUNT(*) FROM project_votes v WHERE v.project_id = p.id) AS votes,
    EXISTS (SELECT 1 FROM project_votes v WHERE v.project_id = p.id AND v.user_id = :me) AS voted,
    EXISTS (SELECT 1 ${COMMENTS} AND c.author_id IS NOT :me AND c.id > COALESCE(s.comment_id, 0)) AS unread,
    EXISTS (SELECT 1 ${COMMENTS} AND c.author_id = :me) AS wrote,
    EXISTS (SELECT 1 FROM project_people a WHERE a.project_id = p.id AND a.user_id = :me AND a.added_by IS NOT :me AND a.added_at > COALESCE(s.at, '')) AS invited,
    i.id AS proposal_id, i.kind AS proposal_kind, i.author_id AS proposal_author
  FROM (SELECT * FROM projects WHERE hidden = 0 OR :staff) p LEFT JOIN project_seen s ON s.project_id = p.id AND s.user_id = :me
    LEFT JOIN proposals i ON i.project_id = p.id`;

/** Of these projects the ones that `me` may see, in the same order. */
function view(db: Db, me: SessionUser, rest: string, params: Record<string, number> = {}): ProjectRow[] {
  const staff = isStaff(me);
  const found = db.prepare(`${SELECT} ${rest}`).all({ me: me.id, staff: Number(staff), ...params }) as unknown as Row[];
  const rows = found.filter((p) => maySee(me, { hidden: p.hidden === 1 }));
  const ids = JSON.stringify(rows.map((p) => p.id));
  const added = db.prepare("SELECT project_id, user_id FROM project_people WHERE project_id IN (SELECT value FROM json_each(?)) ORDER BY added_at, user_id").all(ids) as { project_id: number; user_id: number }[];
  const subtasks = db
    .prepare(
      `SELECT s.id, s.project_id, s.name, s.kind, s.start_day, s.end_day, s.ticket_id, t.status,
         iif(s.ticket_id IS NULL, s.person_id, t.assignee_id) AS person_id, iif(s.ticket_id IS NULL, s.done_at, t.closed_at) AS done_at
       FROM project_subtasks s LEFT JOIN tickets t ON t.id = s.ticket_id
       WHERE s.project_id IN (SELECT value FROM json_each(?)) ORDER BY s.position, s.id`,
    )
    .all(ids) as unknown as SubtaskRow[];
  const person = peopleById(db, [...added.map((r) => r.user_id), ...subtasks.map((r) => r.person_id), ...rows.map((r) => r.proposal_author)]);

  return rows.map((p) => {
    const seen = {
      id: p.id,
      name: p.name,
      about: p.about,
      column: p.column_name,
      hidden: p.hidden === 1,
      doneAt: p.done_at,
      start: p.start_day,
      end: p.end_day,
      people: added.filter((a) => a.project_id === p.id).map((a) => person(a.user_id)!),
      votes: p.votes,
      voted: p.voted === 1,
      comments: p.comments,
      from: p.proposal_id === null ? null : { id: p.proposal_id, kind: p.proposal_kind, author: person(p.proposal_author) },
      subtasks: subtasks
        .filter((s) => s.project_id === p.id)
        .map(
          (s): Subtask => ({
            id: s.id,
            name: s.name,
            kind: s.kind,
            done: s.done_at !== null,
            person: person(s.person_id),
            start: s.start_day,
            end: s.end_day,
            ...(staff && s.ticket_id !== null && { ticket: { id: s.ticket_id, status: s.status! } }),
          }),
        ),
    };
    const on = peopleOn(seen);
    const mine = p.wrote === 1 || (staff && on.some((one) => one.id === me.id)) || (hasRole(me, "lead") && on.length === 0);
    return { ...seen, news: (p.unread === 1 && mine) || (staff && p.invited === 1), can: can(me, seen) };
  });
}

/** Whom a lead put on it, and who still has a subtask to do. Of a finished project also who did one. */
export const peopleOn = (p: Pick<ProjectRow, "people" | "subtasks" | "doneAt">): Person[] => [...p.people, ...p.subtasks.flatMap((s) => (s.person && (!s.done || p.doneAt !== null) ? [s.person] : []))];

/** What is open, in the order of the board. */
export function board(db: Db, me: SessionUser): ProjectRow[] {
  const open = view(db, me, "WHERE p.done_at IS NULL ORDER BY p.position, p.id");
  return COLUMNS.flatMap((column) => open.filter((p) => p.column === column));
}
/** What is finished, the last one on top. */
export function finished(db: Db, me: SessionUser): ProjectRow[] {
  const all = view(db, me, "WHERE p.done_at IS NOT NULL ORDER BY p.done_at DESC, p.id DESC");
  return isStaff(me) ? all : all.slice(0, LAST_DONE);
}
/** Only what is in the lists: a mark in the menu that nobody can find would never go away. */
export const countNews = (db: Db, me: SessionUser) => [...board(db, me), ...finished(db, me)].filter((p) => p.news).length;

/** Undefined when there is none that `me` may see. */
export const findProject = (db: Db, me: SessionUser, id: number): ProjectRow | undefined => view(db, me, "WHERE p.id = :id", { id })[0];

export function readProject(db: Db, me: SessionUser, id: number): Project | undefined {
  const project = findProject(db, me, id);
  if (!project) return undefined;
  const rows = db
    .prepare("SELECT id, author_id, created_at, body, staff_only FROM project_comments WHERE project_id = ? AND (staff_only = 0 OR ?) ORDER BY id")
    .all(id, Number(isStaff(me))) as { id: number; author_id: number | null; created_at: string; body: string; staff_only: number }[];
  const person = peopleById(db, rows.map((c) => c.author_id));
  return { ...project, comments: rows.map((c): Comment => ({ id: c.id, author: person(c.author_id), at: c.created_at, body: c.body, ...(c.staff_only === 1 && { staffOnly: true }) })) };
}

/** Everything in it up to now is no longer new for this person. An open page asks twice a minute, so it only writes when something is new. */
export function markSeen(db: Db, projectId: number, userId: number) {
  db.prepare(
    `INSERT INTO project_seen (project_id, user_id, comment_id, at)
       SELECT :project, :user, COALESCE(MAX(id), 0), :now FROM project_comments WHERE project_id = :project
       ON CONFLICT DO UPDATE SET comment_id = excluded.comment_id, at = excluded.at
         WHERE comment_id < excluded.comment_id OR at < (SELECT added_at FROM project_people WHERE project_id = :project AND user_id = :user)`,
  ).run({ project: projectId, user: userId, now: new Date().toISOString() });
}

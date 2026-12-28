import { HttpError, isStaff, type Db, type SessionUser } from "@rond/platform";
import type { Kind, ProjectRow } from "../../shared/projects/contract.js";
import { isDay } from "../../shared/projects/days.js";
import { COLUMNS, moved, type Column, type Move } from "../../shared/projects/places.js";
import { planned } from "../../shared/projects/plan.js";
import type { Outbox } from "../mail/outbox.js";
import { staffIds } from "../people.js";
import { peopleOn } from "./view.js";

const MAX_OPEN_PROJECTS = 200;
const MAX_SUBTASKS = 200;
/** Over all projects, of somebody without a role. */
const MAX_COMMENTS_PER_HOUR = 60;
/** The answer can get lost on its way back. When the same comes in again within this time, it has to stay one. */
const AGAIN_MINUTES = 10;

const now = () => new Date().toISOString();
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

export interface Period {
  start: string | null;
  end: string | null;
}
/** What somebody says. `staffOnly`: the page told them that only staff would read it. */
export interface Words {
  body: string;
  staffOnly: boolean;
}

/** Two days that exist and are in order, or none at all. */
function mustBeDays({ start, end }: Period) {
  if (start === null && end === null) return;
  if (start === null || end === null || !isDay(start) || !isDay(end) || start > end) throw new HttpError(400, "days_invalid");
}

/** What a change does. Always call it in a transaction. Whether this person may do it is decided before that, in rules.ts. */
export class ProjectWork {
  constructor(private db: Db, private outbox: Outbox) {}

  /** `isNew` false: it is there already, because the same came in before. */
  create(byId: number, { name, column, hidden }: { name: string; column: Column; hidden: boolean }): { id: number; isNew: boolean } {
    const earlier = this.db
      .prepare("SELECT id FROM projects WHERE created_by = ? AND name = ? AND column_name = ? AND hidden = ? AND done_at IS NULL AND created_at > ?")
      .get(byId, name, column, Number(hidden), minutesAgo(AGAIN_MINUTES)) as { id: number } | undefined;
    if (earlier) return { id: earlier.id, isNew: false };
    this.mustHaveRoom();
    const { lastInsertRowid } = this.db
      .prepare("INSERT INTO projects (name, column_name, position, hidden, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)")
      .run(name, column, this.bottomOf(column), Number(hidden), byId, now());
    return { id: Number(lastInsertRowid), isNew: true };
  }

  change(p: ProjectRow, { name = p.name, about = p.about, hidden = p.hidden }: { name?: string; about?: string; hidden?: boolean }) {
    this.db.prepare("UPDATE projects SET name = ?, about = ?, hidden = ? WHERE id = ?").run(name, about, Number(hidden), p.id);
  }

  join(p: ProjectRow, personId: number, byId: number) {
    this.mustBeStaff(personId);
    const at = now();
    const { changes } = this.db.prepare("INSERT INTO project_people (project_id, user_id, added_at, added_by) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING").run(p.id, personId, at, byId);
    if (changes && personId !== byId && !peopleOn(p).some((one) => one.id === personId)) this.outbox.addProject(p.id, personId, at);
  }
  /** What this person did keeps the name, and a ticket goes on. */
  leave(projectId: number, personId: number) {
    this.db.prepare("DELETE FROM project_people WHERE project_id = ? AND user_id = ?").run(projectId, personId);
    this.db.prepare("UPDATE project_subtasks SET person_id = NULL, given_by = NULL, given_at = NULL WHERE project_id = ? AND person_id = ? AND done_at IS NULL").run(projectId, personId);
  }

  /** Starts from the order that is there now, so what another lead has just moved stays. */
  move(move: Move) {
    const rows = this.db.prepare("SELECT id, column_name AS column, position FROM projects WHERE done_at IS NULL ORDER BY position, id").all() as { id: number; column: Column; position: number }[];
    const after = moved(rows, move);
    for (const column of COLUMNS) {
      after
        .filter((p) => p.column === column)
        .forEach((p, i) => {
          if (p.position !== i || p.id === move.id) this.db.prepare("UPDATE projects SET column_name = ?, position = ? WHERE id = ?").run(column, i, p.id);
        });
    }
  }

  plan(p: ProjectRow, { start, end }: Period, along: boolean) {
    mustBeDays({ start, end });
    const after = start && end ? planned(p, { project: p.id, subtask: null, along, start, end }) : p;
    this.db.prepare("UPDATE projects SET start_day = ?, end_day = ? WHERE id = ?").run(start, end, p.id);
    after.subtasks.forEach((s, i) => s !== p.subtasks[i] && this.setDays(s.id, s));
  }

  /** `words` also when it was done already: a second lead can have something to say as well. */
  finish(p: ProjectRow, byId: number, words?: Words) {
    if (p.doneAt === null) this.db.prepare("UPDATE projects SET done_at = ? WHERE id = ?").run(now(), p.id);
    if (words) this.say(p, byId, words);
  }
  bringBack(p: ProjectRow) {
    if (p.doneAt === null) return;
    this.mustHaveRoom();
    this.db.prepare("UPDATE projects SET done_at = NULL, position = ? WHERE id = ?").run(this.bottomOf(p.column), p.id);
  }
  remove(id: number) {
    this.db.prepare("DELETE FROM projects WHERE id = ?").run(id);
  }

  vote(id: number, userId: number, on: boolean) {
    if (on) this.db.prepare("INSERT INTO project_votes (project_id, user_id) VALUES (?, ?) ON CONFLICT DO NOTHING").run(id, userId);
    else this.db.prepare("DELETE FROM project_votes WHERE project_id = ? AND user_id = ?").run(id, userId);
  }

  say(p: ProjectRow, byId: number, { body, staffOnly: forStaff }: Words) {
    const staff = staffIds(this.db).has(byId);
    const staffOnly = Number(p.hidden || forStaff);
    // Sent twice, because an answer got lost: then it is the last thing that was said. "Yes" to a second question is not. Words
    // for staff do not count for words that everybody reads, nor for who has no role: a customer could tell that they are there
    // by how many comments are left in this hour.
    const last = this.db
      .prepare(
        `SELECT author_id AS authorId, body, created_at AS at FROM project_comments
           WHERE project_id = :project AND staff_only <= :staffOnly AND (staff_only = 0 OR :staff OR author_id = :by) ORDER BY id DESC LIMIT 1`,
      )
      .get({ project: p.id, staffOnly, staff: Number(staff), by: byId }) as { authorId: number | null; body: string; at: string } | undefined;
    if (last?.authorId === byId && last.body === body && last.at > minutesAgo(AGAIN_MINUTES)) return;
    const { n } = this.db.prepare("SELECT COUNT(*) AS n FROM project_comments WHERE author_id = ? AND created_at > ?").get(byId, minutesAgo(60)) as { n: number };
    if (!staff && n >= MAX_COMMENTS_PER_HOUR) throw new HttpError(429, "too_many_messages");
    this.db.prepare("INSERT INTO project_comments (project_id, author_id, staff_only, created_at, body) VALUES (?, ?, ?, ?, ?)").run(p.id, byId, staffOnly, now(), body);
  }
  /** One that is not there, or that this person cannot know of, is gone already. */
  unsay(projectId: number, commentId: number, me: SessionUser, erase: boolean) {
    const comment = this.db.prepare("SELECT author_id AS authorId FROM project_comments WHERE id = ? AND project_id = ? AND (staff_only = 0 OR ?)").get(commentId, projectId, Number(isStaff(me))) as
      | { authorId: number | null }
      | undefined;
    if (!comment) return;
    if (comment.authorId !== me.id && !erase) throw new HttpError(403, "forbidden");
    this.db.prepare("DELETE FROM project_comments WHERE id = ?").run(commentId);
  }

  // ---- subtasks ------------------------------------------------------------

  addSubtask(p: ProjectRow, byId: number, { name, kind, ticketId }: { name: string; kind: Kind; ticketId?: number }) {
    if (ticketId !== undefined) {
      if (this.isIn(p, ticketId, name)) return;
    } else {
      const earlier = this.db
        .prepare("SELECT 1 FROM project_subtasks WHERE project_id = ? AND created_by = ? AND name = ? AND kind = ? AND ticket_id IS NULL AND done_at IS NULL AND created_at > ?")
        .get(p.id, byId, name, kind, minutesAgo(AGAIN_MINUTES));
      if (earlier) return;
    }
    if (p.subtasks.length >= MAX_SUBTASKS) throw new HttpError(409, "too_many_subtasks");
    this.db
      .prepare(
        `INSERT INTO project_subtasks (project_id, position, name, kind, ticket_id, created_by, created_at)
           SELECT :project, COALESCE(MAX(position) + 1, 0), :name, :kind, :ticket, :by, :at FROM project_subtasks WHERE project_id = :project`,
      )
      .run({ project: p.id, name, kind: ticketId === undefined ? kind : "bug", ticket: ticketId ?? null, by: byId, at: now() });
  }
  /** Whether this ticket stands in the project under this name already. Throws when it cannot go in. */
  private isIn(p: ProjectRow, ticketId: number, name: string) {
    const ticket = this.db.prepare("SELECT closed_at AS closedAt FROM tickets WHERE id = ?").get(ticketId) as { closedAt: string | null } | undefined;
    if (!ticket) throw new HttpError(404, "ticket_unknown");
    const place = this.db.prepare("SELECT s.project_id AS id, s.name, p.name AS project FROM project_subtasks s JOIN projects p ON p.id = s.project_id WHERE s.ticket_id = ?").get(ticketId) as
      | { id: number; name: string; project: string }
      | undefined;
    if (place?.id === p.id && place.name === name) return true;
    if (place) throw new HttpError(409, "ticket_in_project", place.project);
    if (ticket.closedAt !== null) throw new HttpError(409, "ticket_closed");
    return false;
  }

  changeSubtask(id: number, { name, kind }: { name: string; kind: Kind }) {
    this.db.prepare("UPDATE project_subtasks SET name = ?, kind = ? WHERE id = ?").run(name, kind, id);
  }
  setDays(id: number, days: Period) {
    mustBeDays(days);
    this.db.prepare("UPDATE project_subtasks SET start_day = ?, end_day = ? WHERE id = ?").run(days.start, days.end, id);
  }
  give(projectId: number, id: number, personId: number | null, byId: number) {
    if (personId !== null) this.mustBeStaff(personId);
    const at = personId === null || personId === byId ? null : now();
    this.db.prepare("UPDATE project_subtasks SET person_id = ?, given_by = ?, given_at = ? WHERE id = ?").run(personId, at && byId, at, id);
    if (at) this.outbox.addProject(projectId, personId!, at);
  }
  /** Whoever did it can have lost their role since. Then it is free when it turns out not to be done. */
  tick(s: ProjectRow["subtasks"][number], done: boolean) {
    if (s.done === done) return;
    const personId = s.person && (done || staffIds(this.db).has(s.person.id)) ? s.person.id : null;
    this.db.prepare("UPDATE project_subtasks SET done_at = ?, person_id = ? WHERE id = ?").run(done ? now() : null, personId, s.id);
  }
  moveSubtask(p: ProjectRow, id: number, after: number | null) {
    const list = p.subtasks.map((s) => ({ id: s.id, column: "now" as const }));
    moved(list, { id, column: "now", after }).forEach((s, i) => this.db.prepare("UPDATE project_subtasks SET position = ? WHERE id = ? AND position != ?").run(i, s.id, i));
  }
  removeSubtask(projectId: number, id: number) {
    this.db.prepare("DELETE FROM project_subtasks WHERE id = ? AND project_id = ?").run(id, projectId);
  }

  /** Without a role nobody can have work. What somebody did keeps the name. */
  freeWork() {
    const working = JSON.stringify([...staffIds(this.db)]);
    const NOT_WORKING = "NOT IN (SELECT value FROM json_each(?))";
    this.db.prepare(`DELETE FROM project_people WHERE user_id ${NOT_WORKING}`).run(working);
    this.db.prepare(`UPDATE project_subtasks SET person_id = NULL, given_by = NULL, given_at = NULL WHERE done_at IS NULL AND person_id ${NOT_WORKING}`).run(working);
  }

  // ---- parts ---------------------------------------------------------------

  private bottomOf(column: Column) {
    return (this.db.prepare("SELECT COALESCE(MAX(position) + 1, 0) AS n FROM projects WHERE done_at IS NULL AND column_name = ?").get(column) as { n: number }).n;
  }
  private mustHaveRoom() {
    const { n } = this.db.prepare("SELECT COUNT(*) AS n FROM projects WHERE done_at IS NULL").get() as { n: number };
    if (n >= MAX_OPEN_PROJECTS) throw new HttpError(409, "too_many_projects");
  }
  private mustBeStaff(id: number) {
    if (!staffIds(this.db).has(id)) throw new HttpError(400, "not_staff");
  }
}

import { isStaff, type Db } from "@rond/platform";
import { formatDay } from "../../shared/projects/days.js";
import { peopleById } from "../people.js";
import { maySee } from "../projects/rules.js";
import { fillIn, laterMail, readerOf, type LaterMail } from "./later.js";
import en from "./texts/en.json";
import nl from "./texts/nl.json";
import projectEn from "./texts/project/en.json";
import projectNl from "./texts/project/nl.json";

const TEXTS = { en: { ...en, project: projectEn }, nl: { ...nl, project: projectNl } };

/**
 * What somebody else put this person on or gave them in a project, from `since` on, or null when nothing of that is left
 * to tell. Of a hidden project it tells no name: every mail stays in the sent items of the shared mailbox.
 */
export function renderProjectMail(db: Db, ids: { userId: number; projectId: number; since: string }, publicUrl: string | null): LaterMail | null {
  const reader = readerOf(db, ids.userId);
  const project = db.prepare("SELECT name, hidden, done_at AS doneAt FROM projects WHERE id = ?").get(ids.projectId) as { name: string; hidden: number; doneAt: string | null } | undefined;
  if (!reader || !project || project.doneAt !== null) return null;
  const hidden = project.hidden === 1;
  if (!isStaff(reader) || !maySee(reader, { hidden })) return null;

  const subtasks = db
    .prepare("SELECT name, end_day AS end, given_by AS byId, given_at AS at FROM project_subtasks WHERE project_id = ? AND person_id = ? AND done_at IS NULL AND given_at >= ? ORDER BY position, id")
    .all(ids.projectId, ids.userId, ids.since) as { name: string; end: string | null; byId: number | null; at: string }[];
  const joined = db
    .prepare("SELECT added_by AS byId, added_at AS at FROM project_people WHERE project_id = ? AND user_id = ? AND added_by IS NOT user_id AND added_at >= ?")
    .get(ids.projectId, ids.userId, ids.since) as { byId: number | null; at: string } | undefined;
  const last = subtasks.length > 0 ? subtasks.reduce((a, b) => (b.at > a.at ? b : a)) : joined;
  if (!last) return null;

  const { language } = reader;
  const all = TEXTS[language];
  const texts = all.project;
  const kind = hidden ? "hidden" : subtasks.length === 0 ? "joined" : subtasks.length === 1 ? "subtask" : "subtasks";
  const heading = fillIn(texts[kind], { actor: peopleById(db, [last.byId])(last.byId)?.name ?? all.someone, project: project.name, count: String(subtasks.length) });
  const list = subtasks.map((s) => (s.end ? fillIn(texts.row, { name: s.name, day: formatDay(s.end, language) }) : s.name)).join("\n");
  const paragraphs = hidden ? [texts.hiddenText] : subtasks.length > 0 ? [texts.thisIsIt, list, texts.noTime] : [texts.joinedText, texts.noTime];
  return laterMail(reader, ids.since, publicUrl && `${publicUrl}/projects?open=${ids.projectId}`, { heading, paragraphs, why: texts.why });
}

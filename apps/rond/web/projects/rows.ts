import { COLUMNS } from "../../shared/projects/places";
import type { Person, Project, ProjectRow, Subtask } from "../../shared/projects/contract";

/** What a press does to the projects on the screen. It goes on top of whatever comes in, also when the server has done it already: twice has to give the same as once. */
export type Change<T = ProjectRow> = (all: T[]) => T[];
/** What is open, or what is over. */
export type Which = "open" | "done";
export const edit = (id: number, how: (p: ProjectRow) => Partial<ProjectRow>): Change => (all) => all.map((p) => (p.id === id ? { ...p, ...how(p) } : p));
export const editSubtask = (project: number, id: number, how: (s: Subtask) => Partial<Subtask>) => edit(project, (p) => ({ subtasks: p.subtasks.map((s) => (s.id === id ? { ...s, ...how(s) } : s)) }));

export const rowOf = (project: Project): ProjectRow => ({ ...project, comments: project.comments.length });
/** What is on the board, column by column. */
export const openIn = (all: ProjectRow[]) => COLUMNS.flatMap((c) => all.filter((p) => !p.doneAt && p.column === c));
/** Everybody who is on it, once: whom a lead put there, and who still has a subtask to do. Of a finished project also who did one. */
export const peopleOf = (p: ProjectRow): Person[] => [...new Map([...p.people, ...p.subtasks.flatMap((s) => (s.done && !p.doneAt ? [] : (s.person ?? [])))].map((one) => [one.id, one])).values()];

/** false: just added here. The server has not given it a number yet, so nothing can be done with it. */
export const isSaved = (s: Subtask) => s.id > 0;

/** A list after the server answered about one thing that is in it, or not any more. */
export function placed<T extends { id: number }>(list: T[], row: T, { here, first }: { here: boolean; /** New ones come on top. */ first: boolean }) {
  if (!here) return list.filter((p) => p.id !== row.id);
  if (list.some((p) => p.id === row.id)) return list.map((p) => (p.id === row.id ? row : p));
  return first ? [row, ...list] : [...list, row];
}
/** New on the board is at the bottom, new among the finished ones on top. */
export const settled = (list: ProjectRow[], row: ProjectRow, which: Which) => placed(list, row, { here: (row.doneAt ? "done" : "open") === which, first: which === "done" });

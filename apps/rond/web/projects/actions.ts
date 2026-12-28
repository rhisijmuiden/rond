import { patch, post, put } from "@rond/ui";
import type { Person, Project, ProjectRow, Subtask } from "../../shared/projects/contract";
import { moved, type Move } from "../../shared/projects/places";
import { planned, type Planned } from "../../shared/projects/plan";
import { edit, editSubtask } from "./rows";
import { projectUrl, type ProjectList, type Step } from "./store";

/**
 * Every press without a form: what goes to the server, and next to it what it does to the screen until the answer is
 * there. What goes is how it has to be, never "turn it round": sent twice it stays one.
 */
const subtaskUrl = (project: number, id: number) => `${projectUrl(project)}/subtasks/${id}`;

export function vote(p: ProjectRow): Step {
  const on = !p.voted;
  return { call: () => put<Project>(`${projectUrl(p.id)}/vote`, { on }), how: edit(p.id, (now) => (now.voted === on ? {} : { voted: on, votes: now.votes + (on ? 1 : -1) })) };
}
export const tick = (p: ProjectRow, s: Subtask, done: boolean): Step => ({ call: () => put<Project>(`${subtaskUrl(p.id, s.id)}/done`, { done }), how: editSubtask(p.id, s.id, () => ({ done })) });
export const take = (p: ProjectRow, s: Subtask, me: Person): Step => ({ call: () => post<Project>(`${subtaskUrl(p.id, s.id)}/take`), how: editSubtask(p.id, s.id, ({ person }) => ({ person: person ?? me })) });

let last = 0;
export function addSubtask(p: ProjectRow, name: string): Step {
  const id = --last;
  const before = new Set(p.subtasks.map((s) => s.id));
  /** It can come in by itself before the answer does. */
  const isThere = (s: Subtask) => s.id === id || (s.id > 0 && s.name === name && !before.has(s.id));
  return {
    call: () => post<Project>(`${projectUrl(p.id)}/subtasks`, { name }),
    how: edit(p.id, ({ subtasks }) => (subtasks.some(isThere) ? {} : { subtasks: [...subtasks, { id, name, kind: "task", done: false, person: null, start: null, end: null }] })),
  };
}

export const move = ({ id, column, after }: Move): Step => ({ call: () => put<ProjectList>(`${projectUrl(id)}/place`, { column, after }), how: (all) => moved(all, { id, column, after }) });
export const plan = (days: Planned): Step => ({
  call: () => (days.subtask === null ? put<Project>(`${projectUrl(days.project)}/days`, { start: days.start, end: days.end, along: days.along }) : patch<Project>(subtaskUrl(days.project, days.subtask), { start: days.start, end: days.end })),
  how: (all) => all.map((p) => (p.id === days.project ? planned(p, days) : p)),
});
export const hide = (p: ProjectRow): Step => ({ call: () => patch<Project>(projectUrl(p.id), { hidden: true }), how: edit(p.id, () => ({ hidden: true })) });
export const leave = (p: ProjectRow, me: number): Step => ({
  call: () => post<Project>(`${projectUrl(p.id)}/leave`),
  how: edit(p.id, (now) => ({ people: now.people.filter((one) => one.id !== me), subtasks: now.subtasks.map((s) => (s.person?.id === me && !s.done && !s.ticket ? { ...s, person: null } : s)), can: { ...now.can, leave: false } })),
});
/** It comes back at the bottom of its column. */
export const reopen = (p: ProjectRow): Step => ({
  call: () => put<Project>(`${projectUrl(p.id)}/done`, { done: false }),
  how: (all) => [...all.filter((one) => one.id !== p.id), ...all.filter((one) => one.id === p.id).map((one) => ({ ...one, doneAt: null }))],
});

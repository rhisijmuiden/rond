/** Short ways to make a project and to do something with it, for the tests of the projects. */
import type { Project, ProjectRow, Subtask } from "../shared/projects/contract.ts";
import { ok, type Somebody } from "./helpers.ts";

export const at = (id: number, path = "") => `/api/projects/${id}${path}`;
export const add = (who: Somebody, name = "Studio 1", more: { column?: string; hidden?: boolean } = {}) => ok<Project>(who("POST", "/api/projects", { name, column: "now", hidden: false, ...more }), 201);
export const read = (who: Somebody, id: number) => ok<Project>(who("GET", at(id)));
export const edit = (who: Somebody, id: number, body: object) => ok<Project>(who("PATCH", at(id), body));
export const say = (who: Somebody, id: number, body: string, more: object = {}) => ok<Project>(who("POST", at(id, "/comments"), { body, ...more }));
export const finish = (who: Somebody, id: number, done = true, more: object = {}) => ok<Project>(who("PUT", at(id, "/done"), { done, ...more }));
/** Adds a subtask and gives it. */
export async function subtask(who: Somebody, id: number, name = "Cables", more: object = {}): Promise<Subtask> {
  return (await ok<Project>(who("POST", at(id, "/subtasks"), { name, ...more }))).subtasks.at(-1)!;
}
export const editSubtask = (who: Somebody, id: number, sid: number, body: object) => ok<Project>(who("PATCH", at(id, `/subtasks/${sid}`), body));
export const list = async (who: Somebody, which = "") => (await ok<{ projects: ProjectRow[] }>(who("GET", `/api/projects${which}`))).projects;
export const news = async (who: Somebody) => (await ok<{ news: number }>(who("GET", "/api/projects/counts"))).news;
export const sub = (p: Project | ProjectRow, id: number) => p.subtasks.find((s) => s.id === id)!;

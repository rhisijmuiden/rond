/** Short ways to send in an idea or a plan and to do something with it. */
import type { Proposal, ProposalRow, Software } from "../shared/software/contract.ts";
import { ok, type Somebody } from "./helpers.ts";

export const at = (id: number, path = "") => `/api/proposals/${id}${path}`;
export const idea = (who: Somebody, title = "Ask for leave", more: object = {}) => ok<Proposal>(who("POST", "/api/proposals", { kind: "idea", title, why: "Now it goes by mail", ...more }), 201);
export const plan = (who: Somebody, title = "Search in clips", more: object = {}) => ok<Proposal>(who("POST", "/api/proposals", { kind: "plan", title, why: "Nobody finds a clip", what: "Search in what was said", ...more }), 201);
export const read = (who: Somebody, id: number) => ok<Proposal>(who("GET", at(id)));
export const edit = (who: Somebody, id: number, body: object) => ok<Proposal>(who("PATCH", at(id), body));
export const vote = (who: Somebody, id: number, vote: "up" | "down" | null) => ok<Proposal>(who("PUT", at(id, "/vote"), { vote }));
export const say = (who: Somebody, id: number, body: string) => ok<Proposal>(who("POST", at(id, "/comments"), { body }));
export const approve = async (who: Somebody, id: number, more: object = {}) => ok<Proposal>(who("POST", at(id, "/approve"), { name: "Leave", about: "In the portal", column: "later", version: (await read(who, id)).version, ...more }));
export const decline = async (who: Somebody, id: number, answer = "Not this year") => ok<Proposal>(who("POST", at(id, "/decline"), { answer, version: (await read(who, id)).version }));
export const reopen = (who: Somebody, id: number) => ok<Proposal>(who("POST", at(id, "/reopen")));
export const list = async (who: Somebody, which = "") => (await ok<{ proposals: ProposalRow[] }>(who("GET", `/api/proposals${which}`))).proposals;
export const news = async (who: Somebody) => (await ok<{ news: number }>(who("GET", "/api/proposals/counts"))).news;

export const software = async (who: Somebody) => (await ok<{ software: Software[] }>(who("GET", "/api/software"))).software;
/** Adds a piece of software and gives it. */
export async function addSoftware(who: Somebody, name = "Player", more: object = {}): Promise<Software> {
  const made = await ok<{ software: Software[] }>(who("POST", "/api/software", { name, about: "", icon: "app", url: "", categoryId: null, ...more }), 201);
  return made.software.find((s) => s.name === name)!;
}

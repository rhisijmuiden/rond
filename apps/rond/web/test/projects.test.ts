import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import type { Project, ProjectRow, Subtask } from "../../shared/projects/contract";
import { edit, openIn, peopleOf, rowOf, settled } from "../projects/rows";

// What a press does, without the browser around it.
const stubs: Record<string, string> = {
  "@rond/ui": `const call = (method) => (url, body) => (globalThis.asked.push([method, url, body]), globalThis.answer(url, body));
    export const patch = call("PATCH"), post = call("POST"), put = call("PUT");
    export const watched = (value) => ({ get: () => value, set: (next) => void (value = next), watch: () => () => undefined });
    export const session = { get: () => ({ user: { id: globalThis.me } }), watch: (heard) => void (globalThis.heard = heard) };
    export const stateOf = (url) => ({ data: globalThis.live[url] }), setLive = (url, data) => void (globalThis.live[url] = data), refreshLive = async () => undefined, tell = () => undefined, useLive = null;
    export class ApiError extends Error { constructor(status, code) { super(code); this.status = status; this.code = code; } }
    export const keepUnsent = null, untilConfirmed = (work) => void globalThis.unconfirmed.push(work);
    export const Alert = null, Button = null, Dialog = null, Field = null, Input = null, intoSight = null, useErrorText = null, useSaving = null;`,
};
registerHooks({ resolve: (specifier, context, next) => (specifier in stubs ? { url: `data:text/javascript,${encodeURIComponent(stubs[specifier]!)}`, shortCircuit: true } : next(specifier, context)) });
const live: Record<string, unknown> = {};
const asked: unknown[][] = [];
const unconfirmed: Promise<unknown>[] = [];
Object.assign(globalThis, { live, asked, unconfirmed, me: 1 });
/** Somebody else signs in on the same page. */
const sitsDown = (me: number) => (Object.assign(globalThis, { me }), (globalThis as unknown as { heard: () => void }).heard());
const { addSubtask, leave, move, reopen, take, vote } = await import("../projects/actions");
const { change } = await import("../projects/store");
const { checked } = await import("../projects/form");

const [sanne, milan] = [{ id: 1, name: "Sanne" }, { id: 2, name: "Milan" }];
const can = { vote: true, tick: true, change: true, lead: true, leave: true, erase: false };
const subtask = (id: number, more: Partial<Subtask> = {}): Subtask => ({ id, name: `Subtask ${id}`, kind: "task", done: false, person: null, start: null, end: null, ...more });
const project = (id: number, more: Partial<ProjectRow> = {}): ProjectRow => ({ id, name: `Project ${id}`, about: "", column: "now", hidden: false, doneAt: null, people: [], votes: 3, voted: false, news: false, comments: 0, subtasks: [], start: null, end: null, from: null, can, ...more });
const answerWith = (answer: (url: string) => unknown) => Object.assign(globalThis, { answer });

test("doing it on top of what the server has done already changes nothing", () => {
  const p = project(1, { people: [sanne], subtasks: [subtask(5, { person: sanne }), subtask(6)] });
  const steps = [vote(p), take(p, p.subtasks[1]!, sanne), leave(p, 1), addSubtask(p, "New"), move({ id: 1, column: "later", after: null }), reopen({ ...p, doneAt: "2026-12-01T10:00:00Z" })];
  for (const { how } of steps) assert.deepEqual(how!(how!([p])), how!([p]));
});

test("a subtask that came in by itself is not there twice, and one with the same name from before does not count", () => {
  const p = project(1, { subtasks: [subtask(5, { name: "Cable" })] });
  const { how } = addSubtask(p, "Cable");
  assert.equal(how!([p])[0]!.subtasks.length, 2);
  assert.deepEqual(how!([{ ...p, subtasks: [...p.subtasks, subtask(6, { name: "Cable" })] }])[0]!.subtasks.map((s) => s.id), [5, 6]);
});

test("who was faster keeps a subtask", () => assert.deepEqual(take(project(1, { subtasks: [subtask(5)] }), subtask(5), sanne).how!([project(1, { subtasks: [subtask(5, { person: milan })] })])[0]!.subtasks[0]!.person, milan));

test("stopping frees what is open, and leaves what was done and what is a ticket", () => {
  const mine = [subtask(5, { person: sanne }), subtask(6, { person: sanne, done: true }), subtask(7, { person: sanne, ticket: { id: 9, status: "busy" } })];
  const [after] = leave(project(1, { people: [sanne, milan], subtasks: mine }), 1).how!([project(1, { people: [sanne, milan], subtasks: mine })]);
  assert.deepEqual(after!.people, [milan]);
  assert.deepEqual(after!.subtasks.map((s) => s.person?.id), [undefined, 1, 1]);
});

test("everybody who is on it is there once, and who did one only once it is finished", () => {
  const p = project(1, { people: [milan], subtasks: [subtask(5, { person: milan }), subtask(6, { person: sanne, done: true })] });
  assert.deepEqual(peopleOf(p), [milan]);
  assert.deepEqual(peopleOf({ ...p, doneAt: "2026-12-01T10:00:00Z" }), [milan, sanne]);
});

test("an answer goes to the list where the project is now", () => {
  const done = project(2, { doneAt: "2026-12-01T10:00:00Z" });
  const ids = (list: ProjectRow[]) => list.map((p) => p.id);
  assert.deepEqual(ids(settled([project(1), project(2), project(3)], done, "open")), [1, 3]);
  assert.deepEqual(ids(settled([project(8)], done, "done")), [2, 8]);
  assert.deepEqual(ids(settled([project(1)], project(2), "open")), [1, 2]);
  assert.deepEqual(ids(openIn([project(1, { column: "later" }), done, project(3)])), [3, 1]);
});

test("changes go one after the other, and one that failed does not stop the next", async () => {
  live["/api/projects"] = { projects: [project(1), project(2)] };
  const full = (id: number, more: Partial<Project>): Project => ({ ...project(id), comments: [], ...more });
  let fail!: (error: Error) => void;
  answerWith((url) => (url.includes("/1/") ? new Promise((_, no) => (fail = no)) : Promise.resolve(full(2, { voted: true, votes: 4 }))));
  asked.length = 0;
  const [first, second] = [change(vote(project(1))), change(vote(project(2)))];
  await new Promise(setImmediate);
  assert.deepEqual(asked, [["PUT", "/api/projects/1/vote", { on: true }]]);
  fail(new Error("No connection"));
  await assert.rejects(first);
  await second;
  assert.equal(asked.length, 2);
  assert.deepEqual((live["/api/projects"] as { projects: ProjectRow[] }).projects.map((p) => p.votes), [3, 4]);
});

test("what waited for its turn is never sent as somebody else", async () => {
  answerWith(() => Promise.resolve(null));
  asked.length = 0;
  const waiting = change(vote(project(1)));
  Object.assign(globalThis, { me: 2 });
  await assert.rejects(waiting);
  assert.deepEqual(asked, []);
  Object.assign(globalThis, { me: 1 });
});

test("an answer that comes in when somebody else is there is not shown", async () => {
  live["/api/projects"] = { projects: [project(1)] };
  let answer!: (list: unknown) => void;
  answerWith(() => new Promise((yes) => (answer = yes)));
  const moving = change(move({ id: 1, column: "later", after: null }));
  await new Promise(setImmediate);
  Object.assign(globalThis, { me: 2 });
  answer({ projects: [project(1), project(2, { hidden: true })] });
  await assert.rejects(moving);
  assert.equal((live["/api/projects"] as { projects: ProjectRow[] }).projects.length, 1);
  Object.assign(globalThis, { me: 1 });
});

test("no answer: that one may have worked, what waited behind it is not sent, and the next one goes", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  live["/api/projects"] = { projects: [project(1), project(2)] };
  answerWith(() => new Promise(() => undefined));
  asked.length = 0;
  const hangs = assert.rejects(change(vote(project(1))), { code: "no_answer" });
  const behind = assert.rejects(change(vote(project(2))), { code: "offline" });
  await new Promise(setImmediate);
  t.mock.timers.tick(20_000);
  await Promise.all([hangs, behind]);
  assert.equal(asked.length, 1);
  answerWith(() => Promise.resolve(null));
  await change(vote(project(2)));
  assert.equal(asked.length, 2);
});

test("a lost answer is not called a refusal", async () => {
  answerWith(() => Promise.reject(new TypeError("Failed to fetch")));
  await assert.rejects(change(vote(project(1))), { code: "no_answer" });
});

test("who signs in on this page does not wait for what the one before left hanging", async () => {
  answerWith(() => new Promise(() => undefined));
  void change(vote(project(1))).catch(() => undefined);
  await new Promise(setImmediate);
  sitsDown(2);
  answerWith(() => Promise.resolve(null));
  await change(vote(project(2)));
  sitsDown(1);
});

test("until it is confirmed, leaving the page asks first", async () => {
  answerWith(() => Promise.resolve(null));
  const work = change(vote(project(1)));
  assert.equal(unconfirmed.at(-1), work);
  await work;
});

test("a last day is enough, and half a year is no year", () => {
  const now = "2026-12-28";
  assert.deepEqual(checked({ start: null, end: "2027-01-10" }, now).days, { start: now, end: "2027-01-10" });
  assert.deepEqual(checked({ start: null, end: "2026-12-01" }, now).days, { start: "2026-12-01", end: "2026-12-01" });
  assert.deepEqual(checked({ start: null, end: null }, now).days, { start: null, end: null });
  assert.equal(checked({ start: "2027-01-10", end: null }, now).wrong, "projects.form.needEnd");
  assert.equal(checked({ start: "2027-01-10", end: "2027-01-09" }, now).wrong, "projects.form.endFirst");
  assert.equal(checked({ start: null, end: "0202-01-10" }, now).wrong, "errors.days_invalid");
});

test("the lists have the number of comments, and an edit leaves other projects alone", () => {
  assert.equal(rowOf({ ...project(1), comments: [{ id: 1, author: null, at: "", body: "" }] }).comments, 1);
  const other = project(2);
  assert.equal(edit(1, () => ({ name: "New" }))([project(1), other])[1], other);
});

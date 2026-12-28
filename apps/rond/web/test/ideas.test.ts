import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import type { Proposal, ProposalRow } from "../../shared/software/contract";

// What a press does, without the browser around it.
const stubs: Record<string, string> = {
  "@rond/ui": `const call = (method) => (url, body) => (globalThis.asked.push([method, url, body]), globalThis.answer(url, body));
    export const patch = call("PATCH"), post = call("POST"), put = call("PUT");
    export const watched = (value) => ({ get: () => value, set: (next) => void (value = next), watch: () => () => undefined });
    export const session = { get: () => ({ user: { id: 1 } }), watch: () => undefined };
    export const stateOf = (url) => ({ data: globalThis.live[url] }), setLive = (url, data) => void (globalThis.live[url] = data), refreshLive = async (url) => void globalThis.again.push(url), tell = () => undefined, useLive = null;
    export class ApiError extends Error { constructor(status, code) { super(code); this.status = status; this.code = code; } }
    export const keepUnsent = null, untilConfirmed = () => undefined;`,
};
registerHooks({ resolve: (specifier, context, next) => (specifier in stubs ? { url: `data:text/javascript,${encodeURIComponent(stubs[specifier]!)}`, shortCircuit: true } : next(specifier, context)) });
const live: Record<string, unknown> = {};
const asked: unknown[][] = [];
const again: string[] = [];
Object.assign(globalThis, { live, asked, again });
const answerWith = (answer: () => Promise<unknown>) => Object.assign(globalThis, { answer });
const { PROPOSALS, inOrderOf, shorten, stay, vote } = await import("../software/ideas");
const { change } = await import("../projects/store");

const [noor, milan] = [{ id: 1, name: "Noor" }, { id: 2, name: "Milan" }];
const can = { vote: true, change: false, decide: false, remove: false, erase: false };
const idea = (id: number, more: Partial<ProposalRow> = {}): ProposalRow => ({ id, kind: "idea", title: `Idea ${id}`, why: "", software: null, author: milan, createdAt: "", picture: null, up: 0, down: 0, mine: null, comments: 0, news: false, state: "open", decidedAt: null, answer: "", project: null, can, ...more });
const full = (row: ProposalRow): Proposal => ({ ...row, what: "", pictures: [], version: "1", comments: [] });
const counts = ([{ up, down, mine }]: ProposalRow[]) => [up, down, mine];

test("a vote can be changed and taken back, and doing it twice is the same as once", () => {
  const p = idea(1, { up: 3, down: 1, mine: "up" });
  const to = (which: "up" | "down" | null) => vote(p, which).how!;
  assert.deepEqual(counts(to("down")([p])), [2, 2, "down"]);
  assert.deepEqual(counts(to(null)([p])), [2, 1, null]);
  for (const which of ["up", "down", null] as const) assert.deepEqual(to(which)(to(which)([p])), to(which)([p]));
  assert.deepEqual(to("down")([idea(2)]), [idea(2)], "another one stays as it is");
});

test("votes make the order once, and nothing moves after that", () => {
  const [a, b, c] = [idea(1, { up: 5, down: 4 }), idea(2, { up: 3 }), idea(3, { up: 1 })];
  const order = stay(null, [a, b, c], 1);
  assert.deepEqual(order, [2, 3, 1], "useful minus not useful, and the newest first among equals");
  assert.deepEqual(stay(order, [a, b, { ...c, up: 99 }], 1), order);
  assert.deepEqual(stay(order, [a, b, c, idea(4, { up: 50 })], 1), [2, 3, 1, 4], "that of somebody else comes below");
  assert.deepEqual(stay(order, [a, b, c, idea(4, { author: noor })], 1), [4, 2, 3, 1], "your own on top");
  assert.deepEqual(stay(order, [a, c], 1), order, "what is gone keeps its place, for when it is opened again");
  assert.deepEqual(inOrderOf(order, [a, c]).map((p) => p.id), [3, 1]);
});

test("a decision takes an idea from one list to the other, and opening it again brings it back", async () => {
  live["/api/proposals"] = { proposals: [idea(2), idea(1)] };
  live["/api/proposals/decided"] = { proposals: [idea(9, { state: "declined" })] };
  const ids = (url: string) => (live[url] as { proposals: ProposalRow[] }).proposals.map((p) => p.id);
  const send = (row: ProposalRow) => (answerWith(async () => full(row)), change({ on: PROPOSALS, call: () => (globalThis as unknown as { answer: () => Promise<Proposal> }).answer() }));
  await send(idea(1, { state: "approved" }));
  assert.deepEqual([ids("/api/proposals"), ids("/api/proposals/decided")], [[2], [1, 9]]);
  await send(idea(9));
  assert.deepEqual([ids("/api/proposals"), ids("/api/proposals/decided")], [[9, 2], [1]]);
  await change({ on: PROPOSALS, call: async () => ({ gone: 2 }) });
  assert.deepEqual(ids("/api/proposals"), [9]);
});

test("somebody else decided first: the vote is off the screen again, and the lists are asked for", async () => {
  again.length = 0;
  answerWith(() => Promise.reject(new Error("proposal_decided")));
  const work = change(vote(idea(1), "up"));
  assert.equal(PROPOSALS.waiting.get().length, 1);
  await assert.rejects(work);
  assert.equal(PROPOSALS.waiting.get().length, 0);
  assert.deepEqual(again, ["/api/proposals"]);
});

test("a long text becomes shorter at a whole word", () => {
  assert.equal(shorten("One calendar", 12), "One calendar");
  assert.equal(shorten("One calendar for all", 12), "One…");
  assert.equal(shorten("One calendar for all", 13), "One calendar…");
  assert.equal(shorten("x".repeat(30), 10), `${"x".repeat(9)}…`, "without a space there is nothing better");
  for (let max = 2; max < 20; max++) assert.ok(shorten("One calendar for all", max).length <= max);
});

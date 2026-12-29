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
const { PROPOSALS, begin, goOn, hasBegun, inOrderOf, isAdded, isAnother, shorten, standing, stay, vote } = await import("../software/ideas");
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

const refused = async (code: string, status = 409) => {
  const { ApiError } = (await import("@rond/ui")) as unknown as { ApiError: new (status: number, code: string) => Error };
  return new ApiError(status, code);
};

test("a vote that comes too late has words of its own, and another refusal keeps its own", async () => {
  answerWith(async () => Promise.reject(await refused("proposal_decided")));
  await assert.rejects(change(vote(idea(1), "up")), { code: "vote_late" });
  answerWith(async () => Promise.reject(await refused("not_found", 404)));
  await assert.rejects(change(vote(idea(1), "up")), { code: "not_found" });
});

test("a decision whose answer got lost worked, and nothing else counts as that", async () => {
  const lost = { tried: true, error: await refused("no_answer", 0) };
  assert.equal(standing("open", "approve", lost), "open");
  assert.equal(standing("approved", "approve", lost), "worked");
  assert.equal(standing("declined", "decline", lost), "worked");
  assert.equal(standing("declined", "approve", lost), "late");
  assert.equal(standing("approved", "approve", { tried: false, error: null }), "late", "nothing was pressed here");
  assert.equal(standing("approved", "approve", { tried: true, error: await refused("proposal_changed") }), "late", "the server said no");
  assert.equal(standing("approved", "approve", { tried: true, error: null }), "worked", "the page was loaded again meanwhile");
});

test("words of a lead that were kept do not hide that the idea is another one by now", () => {
  const none = { name: null, about: null, answer: "" };
  assert.equal(hasBegun(none), false);
  for (const some of [{ name: "" }, { about: "Mine" }, { answer: "No" }]) assert.equal(hasBegun({ ...none, ...some }), true, "also when they made it empty");
  assert.equal(isAnother({ version: null }, { version: "1" }), false, "they did not begin yet");
  assert.equal(isAnother({ version: "1" }, { version: "1" }), false);
  assert.equal(isAnother({ version: "1" }, { version: "2" }), true);
});

const picture = (id: string) => ({ id, name: id, width: 1, height: 1 });
const ids = (all: { id: string }[]) => all.map(({ id }) => id).join();

test("a change left halfway goes on with the newest version", () => {
  const first: Proposal = { ...full(idea(1, { why: "Old" })), pictures: [picture("a"), picture("b")] };
  const draft = { ...begin(first), title: "Mine", attachments: [picture("a"), picture("b"), picture("new")] };
  assert.equal(goOn(draft, first, 6), draft, "the same version: nothing to do");
  const now = goOn(draft, { ...first, version: "2", why: "Theirs", pictures: [picture("b"), picture("c")] }, 6);
  assert.deepEqual([now.title, now.why, ids(now.attachments), now.meanwhile], ["Mine", "Theirs", "b,c,new", true]);
  assert.deepEqual([now.began!.version, now.began!.why, now.began!.pictures], ["2", "Theirs", ["b", "c"]], "what is sent is what differs from now");
  assert.equal(ids(goOn(draft, { ...first, version: "2", pictures: [picture("b"), picture("c")] }, 2).attachments), "b,c", "never more than fit");
});

test("after an answer that got lost, somebody hears nothing about their own change", () => {
  const first: Proposal = { ...full(idea(1, { why: "Old" })), pictures: [picture("a")] };
  const draft = { ...begin(first), why: "Mine", attachments: [picture("a"), picture("new")] };
  const now = goOn(draft, { ...first, version: "2", why: "Mine", pictures: [picture("a"), picture("new")] }, 6);
  assert.deepEqual([now.why, ids(now.attachments), now.meanwhile], ["Mine", "a,new", false]);
});

test("software is there already only when all of it is the same", () => {
  const one = { id: 1, name: "Planner", about: "For tv", icon: "tv" as const, url: "https://planner.example.com/", archived: false, categoryId: 5, goesTo: [], bugs: 0, ideas: 0 };
  const mine = { name: " Planner ", about: "For  tv", icon: "tv" as const, url: "https://planner.example.com", categoryId: 5 };
  assert.ok(isAdded([one], mine));
  assert.ok(!isAdded([one], { ...mine, about: "" }));
  assert.ok(!isAdded([one], { ...mine, categoryId: null }));
  assert.ok(!isAdded([{ ...one, archived: true }], mine));
});

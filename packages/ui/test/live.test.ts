import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";

// Just enough of a browser: a window, a document that can be hidden, and a server that answers what `reply` says.
const page = Object.assign(new EventTarget(), { hidden: false });
Object.assign(globalThis, { window: new EventTarget(), document: page });
type Reply = { status?: number; body?: unknown };
let calls: string[] = [];
let reply: (url: string) => Reply | Promise<Reply>;
globalThis.fetch = (async (url: string) => {
  calls.push(url);
  const { status = 200, body = {} } = await reply(url);
  return new Response(JSON.stringify(body), { status });
}) as typeof fetch;

mock.timers.enable({ apis: ["setInterval", "Date"], now: 1_000_000_000 });
const { clearLive, refreshLive, setLive, stateOf, watch } = await import("../src/live.ts");
const settle = () => new Promise((done) => setImmediate(done));
/** Time goes by in steps of ten seconds, in which answers can come in. */
const wait = async (seconds: number) => {
  for (let s = 0; s < seconds; s += 10) {
    mock.timers.tick(10_000);
    await settle();
  }
};
const touch = () => window.dispatchEvent(new Event("keydown"));

let stops: (() => void)[] = [];
/** Watches an address and counts how often the page had to be drawn again. */
function use(url: string) {
  const seen = { times: 0 };
  stops.push(watch(url, () => void seen.times++));
  return seen;
}
beforeEach(async () => {
  for (const stop of stops) stop();
  stops = [];
  clearLive();
  page.hidden = false;
  reply = () => ({ body: { n: 1 } });
  await wait(10);
  touch();
  calls = [];
});

test("one request for everyone who asks for the same thing", async () => {
  use("/a");
  use("/a");
  await settle();
  assert.deepEqual(calls, ["/a"]);
  assert.deepEqual(stateOf("/a"), { data: { n: 1 }, error: null });
});

test("it asks again every half minute, and draws only when something changed", async () => {
  const seen = use("/a");
  await settle();
  await wait(60);
  assert.equal(calls.length, 3);
  assert.equal(seen.times, 1);
  reply = () => ({ body: { n: 2 } });
  await wait(30);
  assert.equal(seen.times, 2);
  assert.deepEqual(stateOf("/a").data, { n: 2 });
});

test("a window nobody can see asks for nothing, and is up to date as soon as it is back", async () => {
  use("/a");
  await settle();
  page.hidden = true;
  await wait(300);
  assert.equal(calls.length, 1);
  page.hidden = false;
  page.dispatchEvent(new Event("visibilitychange"));
  window.dispatchEvent(new Event("focus"));
  assert.equal(calls.length, 2, "coming back gives two events, but one request");
  await settle();
  window.dispatchEvent(new Event("focus"));
  assert.equal(calls.length, 2, "the answer is hardly a moment old");
});

test("a window nobody used for an hour stops asking, until someone touches it", async () => {
  use("/a");
  await wait(62 * 60);
  const before = calls.length;
  await wait(30 * 60);
  assert.equal(calls.length, before, "so the session can end by itself");
  touch();
  assert.equal(calls.length, before + 1);
});

test("nobody looks any more: no more requests, but the answer is still there when you go back", async () => {
  watch("/a", () => undefined)();
  await settle();
  await wait(90);
  assert.equal(calls.length, 1);
  assert.deepEqual(stateOf("/a").data, { n: 1 });
});

test("a connection that is gone for a moment does not empty the page, something that was deleted does", async () => {
  const seen = use("/a");
  await settle();
  reply = () => Promise.reject(new TypeError("offline"));
  await wait(30);
  assert.deepEqual(stateOf("/a").data, { n: 1 });
  assert.ok(stateOf("/a").error instanceof TypeError);
  reply = () => ({ status: 404, body: { error: "not_found" } });
  await wait(30);
  assert.equal(stateOf("/a").data, undefined);
  assert.equal(seen.times, 3);
});

test("a slow answer from before never replaces a newer one", async () => {
  let answer: (r: Reply) => void = () => undefined;
  reply = () => new Promise((resolve) => (answer = resolve));
  use("/a");
  setLive("/a", { n: 5 });
  answer({ body: { n: 4 } });
  await settle();
  assert.deepEqual(stateOf("/a").data, { n: 5 });
});

test("a server that hangs is not asked over and over", async () => {
  reply = () => new Promise(() => undefined);
  use("/a");
  await wait(50);
  assert.equal(calls.length, 1);
  await wait(40);
  assert.equal(calls.length, 2);
});

test("after a change everything under an address is fetched again, except what was just answered", async () => {
  use("/t");
  use("/t/1");
  use("/other");
  watch("/t/old", () => undefined)();
  await settle();
  calls = [];
  setLive("/t/1", { n: 9 });
  await refreshLive("/t", "/t/1");
  assert.deepEqual(calls, ["/t"]);
  use("/t/old");
  assert.deepEqual(calls, ["/t", "/t/old"], "what was not on the page comes when it is shown again");
});

test("nothing stays behind for the next person", async () => {
  const seen = use("/a");
  watch("/b", () => undefined)();
  await settle();
  clearLive();
  assert.equal(stateOf("/a").data, undefined);
  assert.equal(stateOf("/b").data, undefined);
  assert.equal(seen.times, 2);
});

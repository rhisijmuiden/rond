import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";

// Just enough of a browser: a window, a document that can be hidden, and a server that answers what `reply` says.
let pictures: ReturnType<typeof picture>[] = [];
const page = Object.assign(new EventTarget(), { hidden: false, querySelectorAll: () => pictures.filter((p) => p.getAttribute()?.startsWith("/api/")) });
Object.assign(globalThis, { window: new EventTarget(), document: page });
type Reply = { status?: number; body?: unknown };
let calls: string[] = [];
let reply: (url: string) => Reply | Promise<Reply>;
globalThis.fetch = (async (url: string) => {
  calls.push(url);
  const { status = 200, body = {} } = await reply(url);
  return new Response(JSON.stringify(body), { status });
}) as typeof fetch;

mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"], now: 1_000_000_000 });
const { clearLive, refreshLive, setLive, standstill, stateOf, watch } = await import("../src/live.ts");
const settle = () => new Promise((done) => setImmediate(done));
/** Time goes by in steps of ten seconds, in which answers can come in. */
const wait = async (seconds: number) => {
  for (let s = 0; s < seconds; s += 10) {
    mock.timers.tick(10_000);
    await settle();
  }
};
/** What a touch leads to comes after the tap, also when that is a slow one: until then nothing on the page may move. */
const touch = () => {
  const before = calls.length;
  window.dispatchEvent(new Event("pointerdown"));
  mock.timers.tick(500);
  window.dispatchEvent(new Event("pointerup"));
  assert.equal(calls.length, before);
  mock.timers.tick(500);
};
const offline = () => Promise.reject(new TypeError("offline"));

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
  pictures = [];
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

test("whoever comes back after more than an hour sees how it is now", async () => {
  use("/a");
  await settle();
  page.hidden = true;
  await wait(75 * 60);
  page.hidden = false;
  calls = [];
  page.dispatchEvent(new Event("visibilitychange"));
  assert.equal(calls.length, 1);
  await wait(75 * 60);
  calls = [];
  window.dispatchEvent(new Event("focus"));
  assert.equal(calls.length, 0, "with the press that gave it the focus, somebody can be aiming at something");
  mock.timers.tick(500);
  assert.equal(calls.length, 1, "also when the window was in sight all the time");
});

test("a page that stopped waits for a press: it must not move while somebody scrolls or aims at something", async () => {
  use("/a");
  await settle();
  calls = [];
  while (calls.length === 0) mock.timers.tick(1000); // from here on it is known when it looks: every half minute
  await wait(10);
  window.dispatchEvent(new Event("pointermove"));
  await wait(60 * 60 + 10);
  window.dispatchEvent(new Event("pointermove"));
  await wait(60);
  assert.equal(standstill.get(), null, "before it says so, a mouse that moves is somebody who is there");
  await wait(61 * 60);
  calls = [];
  for (const type of ["pointermove", "wheel", "pointerdown"]) window.dispatchEvent(new Event(type));
  await wait(60);
  assert.equal(standstill.get(), "forgotten");
  assert.equal(calls.length, 0);
  window.dispatchEvent(new Event("keydown"));
  mock.timers.tick(500);
  assert.equal(standstill.get(), null, "a key is a press as well");
  await wait(62 * 60);
  assert.equal(standstill.get(), "forgotten");
  window.dispatchEvent(new Event("click"));
  mock.timers.tick(500);
  assert.equal(standstill.get(), null, "and a screen reader sends nothing but the click");
});

test("the connection is back right after an attempt that failed: it is tried again at once, also when somebody opens a page with the same", async () => {
  for (const again of [() => window.dispatchEvent(new Event("online")), () => use("/a")]) {
    clearLive();
    reply = offline;
    use("/a");
    await settle();
    assert.deepEqual(stateOf("/a").data, undefined);
    reply = () => ({ body: { n: 1 } });
    again();
    await settle();
    assert.deepEqual(stateOf("/a").data, { n: 1 });
  }
});

test("whoever comes back while the connection needs a second is one hiccup, however many events that gives", async () => {
  use("/a");
  await settle();
  page.hidden = true;
  await wait(60);
  page.hidden = false;
  calls = [];
  reply = offline;
  page.dispatchEvent(new Event("visibilitychange"));
  await settle();
  window.dispatchEvent(new Event("focus"));
  await settle();
  assert.deepEqual([calls.length, standstill.get()], [1, null]);
});

test("a page that cannot be kept up to date says so, but not at the first hiccup", async () => {
  const told: (string | null)[] = [];
  stops.push(standstill.watch(() => told.push(standstill.get())));
  use("/a");
  await settle();
  reply = offline;
  await wait(30);
  reply = () => ({ body: { n: 1 } });
  await wait(30);
  assert.deepEqual(told, []);
  reply = offline;
  await wait(60);
  assert.deepEqual(told, ["failing"]);
  reply = () => ({ body: { n: 1 } });
  await wait(30);
  assert.deepEqual(told, ["failing", null]);
});

test("a server that hangs is as bad as one that is gone", async () => {
  use("/a");
  await settle();
  reply = () => new Promise(() => undefined);
  await wait(60);
  assert.equal(standstill.get(), null);
  await wait(30);
  assert.equal(standstill.get(), "failing");
  await wait(300);
  assert.equal(standstill.get(), "failing");
});

test("what has nothing to show, was deleted or is no longer on the page says nothing about standing still", async () => {
  reply = offline;
  use("/never");
  await wait(120);
  assert.equal(standstill.get(), null);
  reply = () => ({ body: { n: 1 } });
  use("/gone");
  const leave = watch("/left", () => undefined);
  await settle();
  reply = (url) => (url === "/left" ? { status: 500 } : { status: 404, body: { error: "not_found" } });
  await wait(90);
  assert.equal(standstill.get(), "failing");
  leave();
  assert.equal(standstill.get(), null);
});

test("who goes back to a page that stood still hears about it only when it still does", async () => {
  const leave = watch("/a", () => undefined);
  const close = watch("/a", () => undefined);
  await settle();
  reply = offline;
  await wait(60);
  close();
  assert.equal(standstill.get(), "failing", "a dialog that closes changes nothing");
  leave();
  let fail = () => {};
  reply = (url) => (url === "/a" ? new Promise((_, reject) => (fail = () => reject(new TypeError("offline")))) : { body: {} });
  use("/a");
  use("/b");
  await settle();
  assert.equal(standstill.get(), null, "maybe the connection is back");
  fail();
  await settle();
  assert.equal(standstill.get(), "failing");
});

test("a window nobody used for an hour says so, and after a touch it tells at once when that does not help", async () => {
  use("/a");
  await wait(59 * 60);
  assert.equal(standstill.get(), null);
  await wait(2 * 60);
  assert.equal(standstill.get(), "forgotten");
  touch();
  assert.equal(standstill.get(), null);
  await settle();
  assert.equal(standstill.get(), null);
  await wait(61 * 60);
  reply = offline;
  touch();
  await settle();
  assert.equal(standstill.get(), "failing");
});

test("a clock that is set back does not make it stop", async (t) => {
  use("/a");
  await settle();
  const now = Date.now;
  t.mock.method(Date, "now", () => now() - 60 * 60_000);
  await wait(30);
  assert.equal(calls.length, 2);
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
  reply = offline;
  await wait(30);
  assert.deepEqual(stateOf("/a").data, { n: 1 });
  assert.ok(stateOf("/a").error instanceof TypeError);
  reply = () => ({ status: 404, body: { error: "not_found" } });
  await wait(30);
  assert.equal(stateOf("/a").data, undefined);
  assert.equal(seen.times, 3);
});

/** An `<img>` like the one of Safari: what it asks for ends up in `asked`, and the same address once more does nothing. */
function picture(address: string, complete: boolean, naturalWidth: number, asked: string[]) {
  let attribute: string | null = address;
  return {
    complete,
    naturalWidth,
    getAttribute: () => attribute,
    removeAttribute: () => (attribute = null),
    get src() {
      return new URL(attribute ?? "", "https://rond.example.com").href;
    },
    set src(value) {
      if (value !== attribute) asked.push(value);
      attribute = value;
    },
  };
}

test("a picture that got lost on the way is asked for again along with the rest, until it is there", async () => {
  const asked: string[] = [];
  pictures = [picture("/api/lost", true, 0, asked), picture("/api/there", true, 288, asked), picture("/api/coming", false, 0, asked)];
  use("/a");
  await settle();
  await wait(30);
  assert.deepEqual(asked, ["/api/lost"]);
  window.dispatchEvent(new Event("online"));
  assert.deepEqual(asked, ["/api/lost", "/api/lost"], "at once when the connection is back");
  await wait(62 * 60);
  const before = asked.length;
  await wait(30 * 60);
  assert.equal(asked.length, before, "but it does not keep a session alive either");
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

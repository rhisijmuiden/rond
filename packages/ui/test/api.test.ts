import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

Object.assign(globalThis, { __ROND_VERSION__: "0.2.0" }); // the build does this
const { get, isChanging, isOld, post, put, showsPerson, upload } = await import("../src/api.ts");

/** What the server answers, and which headers it got. */
let answer: { status: number; body: string; headers?: Record<string, string> };
let sent: Record<string, string>[];
/** How often the page was told to find out who is in. */
let asked: number;

globalThis.window = new EventTarget() as never;
window.addEventListener("rond:unauthorized", () => void asked++);
globalThis.fetch = (async (_url: string, { headers }: { headers: Record<string, string> }) => {
  sent.push(headers);
  return new Response(answer.body, answer);
}) as typeof fetch;
globalThis.XMLHttpRequest = class {
  upload = {};
  headers: Record<string, string> = {};
  status = 0;
  responseText = "";
  onload = () => {};
  open() {}
  setRequestHeader(name: string, value: string) {
    this.headers[name] = value;
  }
  send() {
    sent.push(this.headers);
    [this.status, this.responseText] = [answer.status, answer.body];
    this.onload();
  }
} as never;
const send = (signal?: AbortSignal) => upload("/api/attachments", new Blob(["a"], { type: "image/png" }), () => undefined, signal);

beforeEach(() => {
  [answer, sent, asked] = [{ status: 200, body: "{}" }, [], 0];
  showsPerson();
});

test("a file that was taken back before it started is not sent", async () => {
  await assert.rejects(send(AbortSignal.abort()), { name: "AbortError" });
  assert.equal(sent.length, 0);
});

test("who is on the screen goes along with every call", async () => {
  for (const id of [7, undefined]) {
    showsPerson(id);
    sent = [];
    await Promise.all([get("/api/tickets"), put("/api/auth/profile", {}), send()]);
    assert.deepEqual(sent.map((headers) => headers["X-Rond-User"]), Array(3).fill(id && "7"));
  }
});

test("a proxy in front of a server that starts again reads as no connection", async () => {
  const cases: [status: number, body: string, code: string][] = [
    [502, "<h1>Bad gateway</h1>", "offline"],
    [503, '{"error":"Service Unavailable"}', "offline"], // the server itself, while it stops
    [504, "", "offline"],
    [502, '{"error":"update_check_failed"}', "update_check_failed"],
    [500, "<h1>Oops</h1>", "error"],
    [413, "<h1>Too large</h1>", "too_large"],
  ];
  for (const [status, body, code] of cases) {
    answer = { status, body };
    await assert.rejects(get("/api/tickets"), { status, code });
    await assert.rejects(send(), { status, code });
  }
});

test("nobody is in any more, or somebody else: the page finds out who", async () => {
  answer = { status: 401, body: '{"error":"invalid_credentials"}' };
  await assert.rejects(post("/api/auth/login", {}), { code: "invalid_credentials" });
  assert.equal(asked, 0);
  answer = { status: 401, body: '{"error":"unauthorized"}' };
  await assert.rejects(get("/api/tickets"));
  await assert.rejects(send());
  assert.equal(asked, 2);
  answer = { status: 401, body: '{"error":"other_person"}' };
  await assert.rejects(put("/api/auth/password", {}), { code: "other_person" });
  assert.equal(asked, 3);
});

test("a page notices that the server is another version by now, a newer one or an older one", async () => {
  const after = async (...versions: (string | null)[]) => {
    for (const version of versions) {
      answer = { status: version ? 200 : 502, body: "{}", headers: version ? { "X-Rond-Version": version } : {} };
      await get("/api/tickets").catch(() => undefined);
    }
    return isOld();
  };
  assert.equal(isOld(), false, "nothing was said yet");
  assert.equal(await after("0.2.0"), false);
  assert.equal(await after("0.3.0"), true);
  assert.equal(await after(null), true, "what a proxy answers says nothing about it");
  assert.equal(await after("0.2.0"), false, "the update was taken back");
  assert.equal(await after("0.1.0"), true);
});

test("a change that has no answer yet is on its way, also when it goes wrong", async () => {
  const asks = get("/api/tickets");
  assert.equal(isChanging(), false, "only looking changes nothing");
  await asks;
  answer = { status: 500, body: "{}" };
  const [one, two] = [put("/api/auth/profile", {}), post("/api/tickets", {})];
  assert.equal(isChanging(), true);
  await assert.rejects(one);
  await assert.rejects(two);
  assert.equal(isChanging(), false);
});

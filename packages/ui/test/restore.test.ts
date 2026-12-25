import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { restoreBackup } from "../src/restore.ts";

Object.assign(globalThis, { window: new EventTarget() });
const GONE = "connection lost";
/** What the server or a proxy in between answers, one after the other: a page, JSON, or nothing. */
let answers: [number, string | object][] | [typeof GONE][] = [];
let asked: string[] = [];
globalThis.fetch = (async (url: string, { method }: RequestInit) => {
  asked.push(`${method} ${url}`);
  const [status, body = ""] = answers.shift() as [number | string, (string | object)?];
  if (typeof status === "string") throw new TypeError(status);
  return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
}) as typeof fetch;

/** Restores with these answers, and gives how often Rond was asked how it is going. */
const restore = async (...list: (readonly [number, (string | object)?] | typeof GONE)[]) => {
  answers = list.map((a) => (a === GONE ? [a] : a)) as typeof answers;
  await restoreBackup(1, "x", 0);
  return asked.filter((a) => a === "GET /api/backup/runs").length;
};
const busy = [200, { running: true, runs: [], restoreError: null }] as const;
const idle = [200, { running: false, runs: [], restoreError: null }] as const;
const back = [401, { error: "unauthorized" }] as const;
beforeEach(() => void (asked = []));

test("done when Rond is back and has signed everybody out", async () => {
  assert.equal(await restore([200, { ok: true, restarting: true }], busy, GONE, [502, "<h1>Bad gateway</h1>"], back), 4);
  assert.equal(asked[0], "POST /api/backup/restore");
});

test("a proxy that gives up, or a lost connection, says nothing about the restore", async () => {
  for (const given of [[504, "<h1>Gateway Time-out</h1>"], [524, ""], [502, "not from Rond"], GONE] as const) {
    asked = [];
    assert.equal(await restore(given, busy, busy, [503, { error: "Service Unavailable" }], back), 4, String(given));
  }
});

test("a refusal of Rond itself is the answer", async () => {
  await assert.rejects(restore([409, { error: "backup_newer", message: "0.3.0" }]), { code: "backup_newer", message: "0.3.0" });
  assert.equal(asked.length, 1);
});

test("what went wrong after the proxy gave up", async () => {
  const failed = [200, { running: false, runs: [], restoreError: { error: "backup_damaged", message: "unexpected end of file" } }] as const;
  await assert.rejects(restore([504, ""], busy, failed), { code: "backup_damaged", message: "unexpected end of file" });
});

test("not done when nothing is busy and somebody is still signed in", async () => {
  await assert.rejects(restore(GONE, GONE, idle), { code: "restore_stopped" });
});

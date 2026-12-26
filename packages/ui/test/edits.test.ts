import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { editsIn, saveEdits } from "../src/edits.ts";
import { unsaved } from "../src/sending.ts";

const URL = "/api/backup/schedule";
const OPENED = { enabled: false, keep: 4, targetIds: [] as number[], nextRuns: null as string | null };
/** What the server has. */
let there: typeof OPENED;
let refuses = false;
const calls: string[] = [];
Object.assign(globalThis, {
  window: new EventTarget(),
  fetch: async (url: string, { method, body }: RequestInit) => {
    calls.push(`${method} ${url} ${body}`);
    if (refuses) return new Response('{"error":"cron_invalid"}', { status: 400 });
    there = { ...there, ...JSON.parse(String(body)) };
    return Response.json(there);
  },
});
const save = (edits: Partial<typeof OPENED>) => saveEdits<typeof OPENED>(URL, edits);

beforeEach(() => {
  refuses = false;
  calls.length = 0;
  there = { ...OPENED, nextRuns: "tomorrow" };
  unsaved.clear();
});

test("what is different, also inside a list", () => {
  assert.deepEqual(editsIn(OPENED, OPENED, {}), {});
  assert.deepEqual(editsIn(OPENED, { ...OPENED, keep: 5, targetIds: [1] }, {}), { keep: 5, targetIds: [1] });
  assert.deepEqual(editsIn({ ...OPENED, targetIds: [1] }, { ...OPENED, targetIds: [1] }, {}), {});
});

test("a password takes along the server that it was typed for, and not the other way round", () => {
  const opened = { host: "smtp.example.com", port: 587, password: "", sender: "Rond" };
  const typed = (now: Partial<typeof opened>) => editsIn(opened, { ...opened, ...now }, { password: ["host", "port"] });
  assert.deepEqual(typed({ password: "secret" }), { host: "smtp.example.com", port: 587, password: "secret" });
  assert.deepEqual(typed({ port: 465 }), { port: 465 }, "or the password that a colleague has just filled in goes back to the old one");
  assert.deepEqual(typed({}), {});
});

test("what a colleague saved since the page was opened stays", async () => {
  there = { ...there, enabled: true, targetIds: [1] };
  assert.deepEqual(await save({ keep: 6 }), { enabled: true, keep: 6, targetIds: [1], nextRuns: "tomorrow" });
  // In one call: before a second one a colleague can save something as well, or somebody else can sign in on this page.
  assert.deepEqual(calls, [`PATCH ${URL} {"keep":6}`]);
});

test("once it is saved nobody has to be asked about it, and not before that", async () => {
  unsaved.set(URL, { keep: 6 });
  refuses = true;
  await assert.rejects(save({ keep: 6 }), /cron_invalid/);
  assert.equal(unsaved.size, 1);
  refuses = false;
  await save({ keep: 6 });
  assert.equal(unsaved.size, 0);
});

test("what somebody typed while it was being saved stays, also when they walked on to another page", async () => {
  unsaved.set(URL, { keep: 6, enabled: true });
  await save({ keep: 6 });
  assert.deepEqual(unsaved.get(URL), { keep: 6, enabled: true });
});

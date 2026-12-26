import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { editsIn, saveEdits } from "../src/edits.ts";
import { unsaved } from "../src/sending.ts";

const URL = "/api/backup/schedule";
const OPENED = { enabled: false, keep: 4, targetIds: [] as number[], nextRuns: null as string | null };
/** What the server has. */
let there: typeof OPENED;
let refuses = false;
Object.assign(globalThis, {
  window: new EventTarget(),
  fetch: async (_url: string, { method, body }: RequestInit) => {
    if (method === "PUT" && refuses) return new Response('{"error":"cron_invalid"}', { status: 400 });
    if (method === "PUT") there = { ...there, ...JSON.parse(String(body)) };
    return Response.json(there);
  },
});
const save = (edits: Partial<typeof OPENED>) => saveEdits<typeof OPENED>(URL, edits, ({ nextRuns: _n, ...sent }) => sent);

beforeEach(() => {
  refuses = false;
  there = { ...OPENED, nextRuns: "tomorrow" };
  unsaved.clear();
});

test("what is different, also inside a list", () => {
  assert.deepEqual(editsIn(OPENED, OPENED), {});
  assert.deepEqual(editsIn(OPENED, { ...OPENED, keep: 5, targetIds: [1] }), { keep: 5, targetIds: [1] });
  assert.deepEqual(editsIn({ ...OPENED, targetIds: [1] }, { ...OPENED, targetIds: [1] }), {});
});

test("a password goes with the server that it was typed for, not with the one of a colleague", () => {
  const opened = { host: "smtp.example.com", port: 587, password: "", sender: "Rond" };
  const typed = (now: Partial<typeof opened>) => editsIn(opened, { ...opened, ...now }, ["host", "port", "password"]);
  assert.deepEqual(typed({ password: "secret" }), { host: "smtp.example.com", port: 587, password: "secret" });
  assert.deepEqual(typed({ sender: "Us" }), { sender: "Us" });
  assert.deepEqual(typed({}), {});
});

test("what a colleague saved since the page was opened stays", async () => {
  there = { ...there, enabled: true, targetIds: [1] };
  assert.deepEqual(await save({ keep: 6 }), { enabled: true, keep: 6, targetIds: [1], nextRuns: "tomorrow" });
  assert.deepEqual(await save({ enabled: false }), { enabled: false, keep: 6, targetIds: [1], nextRuns: "tomorrow" }, "but the last word is for whoever changes the same field");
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

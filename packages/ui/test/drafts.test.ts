import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { clearDrafts, readDraft, writeDraft } from "../src/drafts.ts";

/** Like the one of a browser: what is stored are properties of the object itself. */
class FakeStorage {
  [key: string]: unknown;
}
Object.defineProperties(FakeStorage.prototype, {
  getItem: { value(this: FakeStorage, key: string) { return Object.hasOwn(this, key) ? this[key] : null; } },
  setItem: { value(this: FakeStorage, key: string, value: string) { this[key] = value; } },
  removeItem: { value(this: FakeStorage, key: string) { delete this[key]; } },
});
const empty = { title: "", body: "", attachments: [] as string[] };
const use = (storage: unknown) => Object.defineProperty(globalThis, "sessionStorage", { configurable: true, get: typeof storage === "function" ? (storage as () => unknown) : () => storage });
beforeEach(() => {
  use(new FakeStorage());
  clearDrafts(1); // person 1 signs in
});

test("a draft comes back, and new fields start empty", () => {
  assert.deepEqual(readDraft(1, "report", empty), empty);
  writeDraft(1, "report", { title: "Geen geluid", body: "" }, { title: "", body: "" });
  assert.deepEqual(readDraft(1, "report", empty), { title: "Geen geluid", body: "", attachments: [] });
});

test("everyone has their own, and an empty draft leaves nothing behind", () => {
  writeDraft(1, "report", { ...empty, title: "van 1" }, empty);
  assert.deepEqual(readDraft(2, "report", empty), empty);
  writeDraft(1, "report", empty, empty);
  assert.deepEqual(Object.keys(sessionStorage), []);
});

test("signing out clears all drafts, somebody else signing in clears those of the others", () => {
  sessionStorage.setItem("something.else", "stays");
  writeDraft(1, "report", { ...empty, title: "a" }, empty);
  writeDraft(1, "reply.7", { ...empty, title: "b" }, empty);
  writeDraft(12, "report", { ...empty, title: "c" }, empty);
  clearDrafts(1);
  assert.deepEqual(Object.keys(sessionStorage).sort(), ["rond.draft.1.reply.7", "rond.draft.1.report", "something.else"]);
  clearDrafts();
  assert.deepEqual(Object.keys(sessionStorage), ["something.else"]);
});

test("what comes in after signing out is not kept, until someone is in again", () => {
  clearDrafts();
  writeDraft(1, "report", { ...empty, title: "a", attachments: ["came in late"] }, empty);
  assert.deepEqual(Object.keys(sessionStorage), []);
  clearDrafts(2);
  writeDraft(2, "report", { ...empty, title: "b" }, empty);
  assert.deepEqual(Object.keys(sessionStorage), ["rond.draft.2.report"]);
});

test("without storage, or with nonsense in it, the form still works", () => {
  sessionStorage.setItem("rond.draft.1.report", "{oops");
  assert.deepEqual(readDraft(1, "report", empty), empty);
  use(() => {
    throw new Error("blocked");
  });
  assert.deepEqual(readDraft(1, "report", empty), empty);
  writeDraft(1, "report", { ...empty, title: "a" }, empty);
  clearDrafts();
});

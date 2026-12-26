import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";
import { setPendingLanguage, takePendingLanguage } from "../src/i18n/pending.ts";
import { FakeStorage, useStorage } from "./storage.ts";

beforeEach(() => {
  mock.timers.reset();
  mock.timers.enable({ apis: ["Date"] });
  useStorage("sessionStorage", new FakeStorage());
});

test("a language that was picked before signing in counts once, and only for a few minutes", () => {
  setPendingLanguage("en");
  mock.timers.tick(4 * 60_000); // Microsoft asks for a code as well
  assert.deepEqual([takePendingLanguage(), takePendingLanguage()], ["en", null]);
  setPendingLanguage("en");
  mock.timers.tick(5 * 60_000); // whoever signs in now is somebody else
  assert.equal(takePendingLanguage(), null);
});

test("it stays in the tab where it was picked", () => {
  setPendingLanguage("en");
  useStorage("sessionStorage", new FakeStorage());
  assert.equal(takePendingLanguage(), null);
});

test("without storage nothing goes wrong", () => {
  useStorage("sessionStorage", () => assert.fail("storage is off"));
  setPendingLanguage("en");
  assert.equal(takePendingLanguage(), null);
});

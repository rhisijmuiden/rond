import assert from "node:assert/strict";
import { test } from "node:test";
import type { Doc } from "../../shared/handbook/format.ts";
import { firstDifference } from "../handbook/differs.ts";

const text = (title: string, ...lines: string[]) => ({ title, doc: { type: "doc", content: lines.map((line) => ({ type: "paragraph", content: line ? [{ type: "text", text: line }] : undefined })) } as unknown as Doc });

test("two texts from the same minute: the first line that differs says which one is which", () => {
  assert.deepEqual(firstDifference(text("Mixer", "One", "Two"), text("Mixer", "One", "Three")), ["Two", "Three"]);
  assert.deepEqual(firstDifference(text("Mixer", "One"), text("The mixer", "One")), ["Mixer", "The mixer"]);
  assert.deepEqual(firstDifference(text("Mixer", "One"), text("Mixer", "One", "Two")), ["", "Two"]);
  assert.deepEqual(firstDifference(text("Mixer", "One", "Two"), text("Mixer", "One")), ["Two", ""]);
  assert.deepEqual(firstDifference(text("Mixer", "One", ""), text("Mixer", "", "One")), ["", ""]);
  const [long] = firstDifference(text("Mixer", "x".repeat(300)), text("Mixer"));
  assert.equal(long!.length, 91);
});

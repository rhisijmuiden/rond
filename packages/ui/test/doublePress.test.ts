import assert from "node:assert/strict";
import { test } from "node:test";
import { strayPress } from "../src/doublePress.ts";

/** Presses one after the other, each as [what it is on, when, and more]. Gives the ones that do nothing. */
function stray(...presses: [on: string, at: number, more?: { x?: number; count?: number }][]) {
  const isStray = strayPress();
  return presses.filter(([on, at, more]) => isStray({ on, at, x: 100, y: 100, count: 1, ...more })).map(([on, at]) => `${on} ${at}`);
}

test("the second half of a double tap does nothing when something else lies there by then", () => {
  assert.deepEqual(stray(["take 1", 1000], ["take 2", 1150]), ["take 2 1150"]);
  assert.deepEqual(stray(["take 1", 1000], ["take 2", 1150], ["take 3", 1300]), ["take 2 1150", "take 3 1300"], "nor the third");
  // A slow double click, on a computer that is set to that.
  assert.deepEqual(stray(["take 1", 1000], ["take 2", 1700, { count: 2 }]), ["take 2 1700"]);
});

test("every other press counts", () => {
  assert.deepEqual(stray(["next", 1000], ["next", 1150], ["next", 1300]), [], "the same button, pressed quickly");
  assert.deepEqual(stray(["take 1", 1000], ["take 2", 1500]), [], "half a second later");
  assert.deepEqual(stray(["take 1", 1000], ["take 2", 1150, { x: 150 }]), [], "somewhere else");
  assert.deepEqual(stray(["take 1", 1]), [], "the first one");
});

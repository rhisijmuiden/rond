import assert from "node:assert/strict";
import { test } from "node:test";
import { move, placeAfter } from "../src/reorder.ts";

test("one item moves, the rest keeps its order", () => {
  const list = ["a", "b", "c", "d"];
  assert.deepEqual(move(list, 0, 2), ["b", "c", "a", "d"]);
  assert.deepEqual(move(list, 3, 0), ["d", "a", "b", "c"]);
  assert.deepEqual(move(list, 1, 1), list);
  assert.deepEqual(list, ["a", "b", "c", "d"], "the original stays as it is");
});

test("a dragged row passes another one when it is past the middle", () => {
  // Heights 40, 100, 40, 40.
  const rows = [0, 40, 140, 180].map((top, i) => ({ top, bottom: [40, 140, 180, 220][i]! }));
  assert.equal(placeAfter(rows, 0, 0), 0);
  assert.equal(placeAfter(rows, 0, 69), 0);
  assert.equal(placeAfter(rows, 0, 71), 1);
  assert.equal(placeAfter(rows, 0, 9999), 3);
  assert.equal(placeAfter(rows, 3, -39), 3);
  assert.equal(placeAfter(rows, 3, -41), 2);
  assert.equal(placeAfter(rows, 3, -9999), 0);
});

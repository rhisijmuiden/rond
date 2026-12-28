import assert from "node:assert/strict";
import { test } from "node:test";
import { COLUMNS, closest, into, moved, step, type Column, type Place } from "../shared/projects/places.ts";

const board = (...columns: number[][]) => columns.flatMap((ids, i) => ids.map((id) => ({ id, column: COLUMNS[i]! })));
const shown = (projects: { id: number; column: Column }[]) => COLUMNS.map((c) => projects.filter((p) => p.column === c).map((p) => p.id));

test("a project goes to a column, after another one or on top", () => {
  const start = board([1, 2, 3], [4], []);
  assert.deepEqual(shown(moved(start, { id: 1, column: "now", after: 3 })), [[2, 3, 1], [4], []]);
  assert.deepEqual(shown(moved(start, { id: 3, column: "now", after: null })), [[3, 1, 2], [4], []]);
  assert.deepEqual(shown(moved(start, { id: 2, column: "next", after: null })), [[1, 3], [2, 4], []]);
  assert.deepEqual(shown(moved(start, { id: 2, column: "next", after: 4 })), [[1, 3], [4, 2], []]);
  assert.deepEqual(shown(moved(start, { id: 2, column: "later", after: null })), [[1, 3], [4], [2]]);
  assert.deepEqual(shown(moved(start, { id: 2, column: "now", after: 1 })), [[1, 2, 3], [4], []], "where it was");
});

test("what somebody else did meanwhile stays", () => {
  const start = board([1, 2, 3], [4], []);
  assert.deepEqual(shown(moved(start, { id: 1, column: "next", after: 3 })), [[2, 3], [4, 1], []], "the one before it went elsewhere: at the end");
  assert.deepEqual(shown(moved(start, { id: 9, column: "next", after: 4 })), [[1, 2, 3], [4], []], "it is gone");
});

test("the arrows walk through all columns as one order, and back the same way", () => {
  let projects = board([1, 2], [], [3, 4]);
  const seen = [];
  for (let move; (move = step(projects, 4, -1)); ) seen.push(shown((projects = moved(projects, move))));
  assert.deepEqual(seen, [[[1, 2], [], [4, 3]], [[1, 2], [4], [3]], [[1, 2, 4], [], [3]], [[1, 4, 2], [], [3]], [[4, 1, 2], [], [3]]]);
  let back = 0;
  for (let move; (move = step(projects, 4, 1)); back++) projects = moved(projects, move);
  assert.equal(back, 5);
  assert.deepEqual(shown(projects), [[1, 2], [], [3, 4]]);
});

test("to another column, at the place that is closest", () => {
  const projects = board([1, 2], [], [3, 4]);
  assert.deepEqual(shown(moved(projects, into(projects, 4, "now"))), [[1, 2, 4], [], [3]]);
  assert.deepEqual(shown(moved(projects, into(projects, 1, "later"))), [[2], [], [1, 3, 4]]);
  assert.deepEqual(shown(moved(projects, into(projects, 4, "next"))), [[1, 2], [4], [3]]);
});

test("the closest place: the column first, also when they are below each other", () => {
  const place = (column: Column, after: number | null, x: number, y: number): Place => ({ column, after, x, y });
  const beside = [place("now", null, 0, 0), place("now", 1, 0, 500), place("next", null, 300, 0), place("next", 2, 300, 100)];
  assert.equal(closest(beside, 140, 480).after, 1);
  assert.equal(closest(beside, 160, 480).after, 2);
  assert.equal(closest(beside, 0, 249).after, null, "halfway a high card, whatever the height of the one that is dragged");
  assert.equal(closest(beside, 0, 251).after, 1);
  const below = [place("now", null, 0, 0), place("next", null, 0, 200), place("later", null, 0, 260)];
  assert.equal(closest(below, 90, 235).column, "later");
});

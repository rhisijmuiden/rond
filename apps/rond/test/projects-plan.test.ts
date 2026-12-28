import assert from "node:assert/strict";
import { test } from "node:test";
import { monthsIn, planned, range, replan } from "../shared/projects/plan.ts";

const plan = { start: "2026-12-28", end: "2027-01-03" };
test("a bar moves by whole days, and its ends make it longer or shorter, never less than a day", () => {
  assert.deepEqual(replan(plan, "all", 7), { start: "2027-01-04", end: "2027-01-10" });
  assert.deepEqual(replan(plan, "all", -1), { start: "2026-12-27", end: "2027-01-02" });
  assert.deepEqual(replan(plan, "start", 2), { start: "2026-12-30", end: "2027-01-03" });
  assert.deepEqual(replan(plan, "start", 99), { start: "2027-01-03", end: "2027-01-03" });
  assert.deepEqual(replan(plan, "end", -99), { start: "2026-12-28", end: "2026-12-28" });
  assert.deepEqual(replan(plan, "end", 1), { start: "2026-12-28", end: "2027-01-04" });
});
test("a project takes along what still has to be done, and the same thing sent twice stays one", () => {
  const project = { id: 1, ...plan, subtasks: [{ id: 2, done: true, ...plan }, { id: 3, done: false, start: "2026-12-30", end: "2027-01-02" }, { id: 4, done: false, start: null, end: null }] };
  const ask = { project: 1, subtask: null, along: true, start: "2027-01-04", end: "2027-01-10" };
  const after = planned(project, ask);
  assert.deepEqual([after.start, after.end], ["2027-01-04", "2027-01-10"]);
  assert.deepEqual(after.subtasks.map((s) => s.start), ["2026-12-28", "2027-01-06", null]);
  assert.deepEqual(planned(after, ask), after);
  assert.deepEqual(planned(project, { ...ask, along: false }).subtasks, project.subtasks);
  assert.deepEqual(planned(project, { ...ask, subtask: 3, along: false }).subtasks.map((s) => s.start), ["2026-12-28", "2027-01-04", null]);
});
test("the weeks begin on a Monday, and hold what is planned", () => {
  assert.deepEqual(range([], "2026-12-26"), { first: "2026-11-23", weeks: 57 });
  assert.equal(range([{ start: "2026-09-02", end: "2026-10-01" }], "2026-12-26").first, "2026-08-31");
  assert.equal(range([{ start: "2019-01-01", end: "2026-10-01" }], "2026-12-26").first, "2025-12-22", "not further back than a year");
  assert.equal(range([{ start: "2027-01-01", end: "2028-06-30" }], "2026-12-26").weeks, 84);
});
test("every month begins once", () => {
  assert.deepEqual(monthsIn("2026-11-23", 16), ["2026-11-23", "2026-12-01", "2027-01-01", "2027-02-01", "2027-03-01"]);
});

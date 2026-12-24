import assert from "node:assert/strict";
import { test } from "node:test";
import { parseCron, toCron } from "../src/weekly.ts";

test("the defaults come back exactly as they were", () => {
  assert.deepEqual(parseCron("0 3 * * 0"), { days: [0], time: "03:00" });
  assert.deepEqual(parseCron("0 3 * * 1-6"), { days: [1, 2, 3, 4, 5, 6], time: "03:00" });
  for (const line of ["0 3 * * 0", "0 3 * * 1-6"]) assert.equal(toCron(parseCron(line)!), line);
});

test("every choice of days survives the round trip", () => {
  for (let set = 0; set < 128; set++) {
    const moment = { days: [0, 1, 2, 3, 4, 5, 6].filter((day) => set & (1 << day)), time: "23:05" };
    assert.deepEqual(parseCron(toCron(moment)), moment);
  }
});

test("reads every day, ranges, lists and 7 as Sunday", () => {
  const days = (weekdays: string) => parseCron(`30 14 * * ${weekdays}`)?.days;
  assert.deepEqual(days("*"), [0, 1, 2, 3, 4, 5, 6]);
  assert.deepEqual(days("1,3,5"), [1, 3, 5]);
  assert.deepEqual(days("5,1-2,1"), [1, 2, 5]);
  assert.deepEqual(days("7"), [0]);
  assert.deepEqual(days("5-7"), [0, 5, 6]);
  assert.deepEqual(days("0-7"), [0, 1, 2, 3, 4, 5, 6]);
  assert.equal(parseCron("  05  03 * *  1 ")?.time, "03:05");
});

test("writes short lines", () => {
  const line = (...days: number[]) => toCron({ days, time: "03:00" });
  assert.equal(line(0, 1, 2, 3, 4, 5, 6), "0 3 * * *");
  assert.equal(line(1, 2), "0 3 * * 1,2");
  assert.equal(line(0, 2, 3, 4, 6), "0 3 * * 0,2-4,6");
});

test("leaves alone what is more than days and a time", () => {
  const lines = ["", "@daily", "elke zondag", "*/30 * * * *", "0 * * * *", "0 3,15 * * 0", "0 3 1 * *", "0 3 * 1 *", "0 3 ? * 0", "0 0 3 * * 0", "0 3 * *", "0 3 * * MON", "0 3 * * 1-5/2", "0 3 * * 5#1", "0 3 * * 5L", "0 3 * * 8", "0 3 * * 5-1", "0 3 * * 1,", "60 3 * * 0", "0 24 * * 0"];
  for (const line of lines) assert.equal(parseCron(line), null, line);
});

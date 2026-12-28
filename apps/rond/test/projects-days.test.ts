import assert from "node:assert/strict";
import { test } from "node:test";
import { addDays, daysBetween, formatDay, formatDays, isDay, mondayOf, today, weekOf } from "../shared/projects/days.ts";

test("only a day that exists counts, in this century", () => {
  for (const day of ["2026-12-28", "2028-02-29", "2000-01-01", "2099-12-31"]) assert.ok(isDay(day), day);
  for (const text of ["", "2026-02-29", "2026-02-30", "2026-13-01", "2026-00-10", "2026-1-2", "28-12-2026", "0002-12-28", "0202-12-28", "12026-12-28", "2100-01-01", "2026-12-28T00:00", " 2026-12-28", "2026-12-28\n"]) assert.ok(!isDay(text), JSON.stringify(text));
});

test("adding and counting days, over the end of a month and a year and over summer time", () => {
  assert.equal(addDays("2026-12-28", 7), "2027-01-04");
  assert.equal(addDays("2027-01-01", -1), "2026-12-31");
  assert.equal(addDays("2028-02-28", 1), "2028-02-29");
  assert.equal(addDays("2027-02-28", 1), "2027-03-01");
  // In the Netherlands 28 March 2027 has 23 hours and 31 October 2027 has 25.
  for (const day of ["2027-03-27", "2027-03-28", "2027-10-30", "2027-10-31"]) {
    assert.equal(daysBetween(day, addDays(day, 1)), 1);
    assert.equal(addDays(addDays(day, 1), -1), day);
  }
  assert.equal(daysBetween("2027-01-04", "2026-12-28"), -7);
  for (let day = "2026-01-01", n = 0; n < 3000; n++, day = addDays(day, 1)) assert.equal(daysBetween("2026-01-01", day), n);
});

test("weeks begin on Monday and have the number of the calendar on the wall", () => {
  assert.equal(mondayOf("2026-12-28"), "2026-12-28");
  assert.equal(mondayOf("2027-01-03"), "2026-12-28", "a Sunday belongs to the week before");
  const weeks: Record<string, number> = {
    "2026-12-27": 52, "2026-12-28": 53, "2027-01-03": 53, "2027-01-04": 1, // 2026 has 53 weeks
    "2024-12-29": 52, "2024-12-30": 1, "2025-12-28": 52, "2025-12-29": 1, "2026-01-01": 1,
    "2021-01-01": 53, "2021-01-04": 1, "2022-01-02": 52, "2032-12-31": 53, "2028-02-29": 9,
  };
  for (const [day, week] of Object.entries(weeks)) assert.equal(weekOf(day), week, day);
  for (let monday = "2026-01-05", n = 0; n < 500; n++, monday = addDays(monday, 7)) {
    assert.equal(weekOf(addDays(monday, 6)), weekOf(monday));
    const next = weekOf(addDays(monday, 7));
    assert.ok(next === weekOf(monday) + 1 || (next === 1 && weekOf(monday) >= 52), monday);
  }
});

test("what day it is comes from the clock of the browser", () => {
  assert.equal(today(new Date(2026, 11, 31, 23, 59)), "2026-12-31");
  assert.equal(today(new Date(2027, 0, 1, 0, 0)), "2027-01-01");
});

test("a day as people write it, with the year only when it is far away", () => {
  assert.equal(formatDay("2027-02-26", "nl", "2027-01-01"), "26\u00a0feb");
  assert.equal(formatDay("2027-02-26", "en", "2027-01-01"), "26\u00a0Feb");
  assert.equal(formatDay("2027-02-26", "nl", "2026-12-26"), "26\u00a0feb", "next year, but two months from now");
  assert.equal(formatDay("2027-12-26", "nl", "2026-12-26"), "26\u00a0dec\u00a02027");
  assert.equal(formatDay("2026-02-26", "en", "2026-12-26"), "26\u00a0Feb\u00a02026");
  assert.equal(formatDays("2026-12-28", "2027-01-08", "nl", "2026-12-26"), "28\u00a0dec – 8\u00a0jan");
  assert.equal(formatDays("2027-01-08", "2027-01-08", "nl", "2026-12-26"), "8\u00a0jan");
});

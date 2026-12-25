import assert from "node:assert/strict";
import { test } from "node:test";
import { formatMoment, formatSince } from "../src/dates.ts";

const NOW = new Date(2026, 11, 24, 15, 0).getTime();
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
const since = (minutes: number, lang = "nl") => formatSince(ago(minutes), lang, NOW).replace(/\u00a0/g, " ");
const HOUR = 60;
const DAY = 24 * HOUR;

test("how long something has been going on, in steps that matter", () => {
  assert.equal(since(0), "1 min");
  assert.equal(since(-2), "1 min", "the clock of the server may be ahead");
  assert.equal(since(59), "59 min");
  assert.equal(since(HOUR), "1 uur");
  assert.equal(since(DAY - 1), "23 uur");
  assert.equal(since(DAY), "1 dag");
  assert.equal(since(13 * DAY), "13 dagen");
  assert.equal(since(2 * HOUR, "en"), "2 hours");
  assert.equal(since(3 * DAY, "en"), "3 days");
});

test("after two weeks the date, with the year when it is another one", () => {
  assert.equal(since(21 * DAY), "3 dec");
  assert.equal(since(365 * DAY, "en"), "24 Dec 2025");
});

test("the moment: only the time when it was today", () => {
  const moment = (minutes: number) => formatMoment(ago(minutes), "nl", NOW);
  assert.equal(moment(28), "14:32");
  assert.equal(moment(DAY), "23 dec 15:00");
  assert.equal(moment(365 * DAY), "24 dec 2025 15:00");
});

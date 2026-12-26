import assert from "node:assert/strict";
import { test } from "node:test";
import { formatDateTime, formatMoment, formatSince } from "../src/dates.ts";

const NOW = new Date(2026, 11, 24, 15, 0).getTime();
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
const since = (minutes: number, lang = "nl") => formatSince(ago(minutes), lang, NOW).replace(/\u00a0/g, " ");
const HOUR = 60;
const DAY = 24 * HOUR;

test("a formatter is made once, however long the list is", (t) => {
  const dates = t.mock.method(Intl, "DateTimeFormat");
  const numbers = t.mock.method(Intl, "NumberFormat");
  for (let i = 0; i < 50; i++) {
    formatDateTime(ago(i), "nl");
    since(i);
  }
  assert.deepEqual([dates.mock.callCount(), numbers.mock.callCount()], [1, 1]);
});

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

test("a phone that travels tells the time of where it is", (t) => {
  const { TZ } = process.env;
  t.after(() => (TZ ? (process.env.TZ = TZ) : delete process.env.TZ));
  const times = ["Europe/Amsterdam", "Europe/London"].map((zone) => {
    process.env.TZ = zone;
    return formatMoment("2026-12-24T13:32:00Z", "nl", NOW);
  });
  assert.deepEqual(times, ["14:32", "13:32"]);
});

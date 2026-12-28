/**
 * Days without a time: "2026-12-28". Such texts can be compared and sorted as they are. All counting goes in UTC, where
 * every day has 24 hours, so no time zone and no summer time gets into it.
 */
const DAY = 86_400_000;
const timeOf = (day: string) => Date.parse(day); // without a time it is midnight in UTC, in every browser
const dayOf = (time: number) => new Date(time).toISOString().slice(0, 10);

/** A day that exists, in this century. A date field gives "0002-12-28" while somebody still types the year. */
export const isDay = (text: string) => /^20\d\d-\d\d-\d\d$/.test(text) && !Number.isNaN(timeOf(text)) && dayOf(timeOf(text)) === text;
/** What day it is where this browser or server is. */
export const today = (now = new Date()) => dayOf(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
export const addDays = (day: string, days: number) => dayOf(timeOf(day) + days * DAY);
/** Below zero when `to` comes first. */
export const daysBetween = (from: string, to: string) => (timeOf(to) - timeOf(from)) / DAY;

export const mondayOf = (day: string) => addDays(day, -((new Date(timeOf(day)).getUTCDay() + 6) % 7));
/** The number of the week (ISO 8601): week 1 is the one with the first Thursday of the year. */
export function weekOf(day: string) {
  const thursday = addDays(mondayOf(day), 3);
  return Math.floor(daysBetween(`${thursday.slice(0, 4)}-01-01`, thursday) / 7) + 1;
}

const made = new Map<string, Intl.DateTimeFormat>();
/** "26 feb" or "26 Feb", with the year when it is half a year or more from `now`: closer by, nobody takes it for another year. */
export function formatDay(day: string, lang: string, now = today()) {
  const year = Math.abs(daysBetween(now, day)) < 183 ? undefined : "numeric";
  const key = `${lang} ${year}`;
  if (!made.has(key)) made.set(key, new Intl.DateTimeFormat(lang === "nl" ? "nl-NL" : "en-GB", { day: "numeric", month: "short", year, timeZone: "UTC" }));
  return made.get(key)!.format(timeOf(day)).replaceAll(" ", "\u00a0"); // a day stays on one line
}
/** "28 dec – 8 jan", or only "8 jan". */
export const formatDays = (start: string, end: string, lang: string, now = today()) => (start === end ? "" : `${formatDay(start, lang, now)} – `) + formatDay(end, lang, now);

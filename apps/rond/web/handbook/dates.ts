/** How the handbook says when something was: "on 12 December", "3 days ago". By the calendar, so what was done last night was yesterday. */
const DAY = 24 * 60 * 60_000;
const midnight = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();

/** 0 is today. */
export const daysSince = (iso: string, now = new Date()) => Math.max(0, Math.round((midnight(now) - midnight(new Date(iso))) / DAY));

/** Whole months. */
export function monthsSince(iso: string, now = new Date()) {
  const then = new Date(iso);
  return (now.getFullYear() - then.getFullYear()) * 12 + now.getMonth() - then.getMonth() - (now.getDate() < then.getDate() ? 1 : 0);
}

/** "today", "3 days ago", "5 weeks ago", "14 months ago". */
export function ago(iso: string, lang: string, now = new Date()) {
  const days = daysSince(iso, now);
  const [count, unit] = days < 14 ? ([days, "day"] as const) : days < 60 ? ([Math.round(days / 7), "week"] as const) : ([Math.max(2, monthsSince(iso, now)), "month"] as const);
  return new Intl.RelativeTimeFormat(lang, { numeric: "auto" }).format(-count, unit);
}

/** "12 December", with the year only when it is another one. */
export function dayOf(iso: string, lang: string, now = new Date()) {
  const date = new Date(iso);
  return date.toLocaleDateString(lang === "nl" ? "nl-NL" : "en-GB", { day: "numeric", month: "long", year: date.getFullYear() === now.getFullYear() ? undefined : "numeric" });
}

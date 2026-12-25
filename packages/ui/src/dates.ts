/** Dates and times as people read them, in the time zone of the browser unless another one is given. */
const locale = (lang: string) => (lang === "nl" ? "nl-NL" : "en-GB");

export const formatDateTime = (iso: string, lang: string, timeZone?: string) => new Date(iso).toLocaleString(locale(lang), { dateStyle: "medium", timeStyle: "short", timeZone });
export const formatDate = (iso: string, lang: string) => new Date(iso).toLocaleDateString(locale(lang), { dateStyle: "long" });
/** 0 is Sunday; so was 7 January 2024. */
export const weekdayName = (day: number, lang: string, weekday: "short" | "long") => new Date(Date.UTC(2024, 0, 7 + day)).toLocaleDateString(locale(lang), { weekday, timeZone: "UTC" });

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** "3 dec", with the year only when it is another one. */
const shortDate = (date: Date, lang: string, now: number) =>
  date.toLocaleDateString(locale(lang), { day: "numeric", month: "short", year: date.getFullYear() === new Date(now).getFullYear() ? undefined : "numeric" });

/** How long something has been going on: "20 min", "2 uur", "3 dagen". After two weeks the date says more. */
export function formatSince(iso: string, lang: string, now = Date.now()): string {
  const date = new Date(iso);
  const age = Math.max(0, now - date.getTime()); // the clock of the server may be a little ahead
  if (age >= 14 * DAY) return shortDate(date, lang, now);
  const [unit, size] = age < HOUR ? (["minute", MINUTE] as const) : age < DAY ? (["hour", HOUR] as const) : (["day", DAY] as const);
  return new Intl.NumberFormat(locale(lang), { style: "unit", unit, unitDisplay: unit === "minute" ? "short" : "long" }).format(Math.max(1, Math.floor(age / size)));
}

/** When something happened: "14:32" today, "3 dec 14:32" before that. */
export function formatMoment(iso: string, lang: string, now = Date.now()): string {
  const date = new Date(iso);
  const time = date.toLocaleTimeString(locale(lang), { hour: "2-digit", minute: "2-digit" });
  return date.toDateString() === new Date(now).toDateString() ? time : `${shortDate(date, lang, now)} ${time}`;
}

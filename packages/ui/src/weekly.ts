/** Some days of the week at one time. The server stores it as a cron line; people never have to see that. */
export interface Weekly {
  /** 0 is Sunday, in ascending order. Empty while someone is still choosing. */
  days: number[];
  /** "03:00" */
  time: string;
}

const LINE = /^\s*(\d{1,2})\s+(\d{1,2})\s+\*\s+\*\s+(\S*)\s*$/;
const pad = (n: number) => String(n).padStart(2, "0");

/** null for a line that says something else, such as every hour or once a month. */
export function parseCron(line: string): Weekly | null {
  const [, minute, hour, weekdays] = LINE.exec(line) ?? [];
  const days = weekdays === undefined ? null : parseDays(weekdays);
  if (!days || Number(minute) > 59 || Number(hour) > 23) return null;
  return { days, time: `${pad(Number(hour))}:${pad(Number(minute))}` };
}

function parseDays(text: string): number[] | null {
  const days = new Set<number>();
  for (const part of text ? text.split(",") : []) {
    const [, from, to = from] = /^([0-7])(?:-([0-7]))?$/.exec(part === "*" ? "0-6" : part) ?? [];
    if (!from || to! < from) return null;
    for (let day = Number(from); day <= Number(to); day++) days.add(day % 7); // 7 is Sunday as well
  }
  return [...days].sort();
}

export function toCron({ days, time }: Weekly): string {
  const [hour, minute] = time.split(":").map(Number);
  return `${minute} ${hour} * * ${formatDays(days)}`;
}

/** Three or more days in a row become a range, so the default "1-6" comes back as it was. */
function formatDays(days: number[]): string {
  if (days.length === 7) return "*";
  const rows: number[][] = [];
  for (const day of [...days].sort()) {
    const row = rows.at(-1);
    if (row?.at(-1) === day - 1) row!.push(day);
    else rows.push([day]);
  }
  return rows.map((row) => (row.length > 2 ? `${row[0]}-${row.at(-1)}` : row.join(","))).join(",");
}

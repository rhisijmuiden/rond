import { addDays, daysBetween, mondayOf } from "./days.ts";

export interface Plan {
  start: string;
  end: string;
}
/** What of a bar is dragged: all of it, or one of its ends. */
export type Grip = "all" | "start" | "end";

/** The plan after a bar was dragged by whole days. It never gets shorter than one day. */
export function replan({ start, end }: Plan, grip: Grip, days: number): Plan {
  const length = daysBetween(start, end);
  return { start: grip === "end" ? start : addDays(start, grip === "start" ? Math.min(days, length) : days), end: grip === "start" ? end : addDays(end, grip === "end" ? Math.max(days, -length) : days) };
}

/** What is asked: the days as they have to be, so the same thing sent twice stays one. */
export interface Planned extends Plan {
  project: number;
  /** null: the project itself. */
  subtask: number | null;
  /** The project takes along what still has to be done, by as many days as its start moves. What is done stays where it was. */
  along: boolean;
}
interface Item {
  id: number;
  start: string | null;
  end: string | null;
}
export const hasPlan = <T extends Omit<Item, "id">>(it: T): it is T & Plan => !!it.start && !!it.end;

/** A project after that. The server does the same. */
export function planned<P extends Item & { subtasks: (Item & { done: boolean })[] }>(project: P, { subtask, along, start, end }: Planned): P {
  const by = along && project.start ? daysBetween(project.start, start) : 0;
  const subtasks = project.subtasks.map((s) => (s.id === subtask ? { ...s, start, end } : by && !s.done && hasPlan(s) ? { ...s, ...replan(s, "all", by) } : s));
  return { ...project, ...(subtask === null && { start, end }), subtasks };
}

/** The weeks on the timeline: from four weeks before today, or earlier when something runs since then, until a year from now. At most a year back. */
export function range(plans: Plan[], now: string) {
  const early = plans.reduce((first, p) => (p.start < first ? p.start : first), addDays(now, -28));
  const late = plans.reduce((last, p) => (p.end > last ? p.end : last), addDays(now, 364));
  const oldest = addDays(now, -364);
  const first = mondayOf(early < oldest ? oldest : early);
  return { first, weeks: Math.ceil((daysBetween(first, late) + 1) / 7) };
}

/** The first days of the months in that time. */
export function monthsIn(first: string, weeks: number) {
  const months = [first];
  for (let day = first; (day = addDays(`${day.slice(0, 7)}-28`, 4).slice(0, 8) + "01") < addDays(first, weeks * 7); ) months.push(day);
  return months;
}

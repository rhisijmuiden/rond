import { cx } from "@rond/ui";
import { useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { flushSync } from "react-dom";
import type { Person, ProjectRow, Subtask } from "../../shared/projects/contract";
import { addDays, daysBetween, formatDay, formatDays, mondayOf, today, weekOf } from "../../shared/projects/days";
import { hasPlan, monthsIn, range, replan, type Grip, type Plan, type Planned } from "../../shared/projects/plan";
import { follow } from "./follow";
import { OpenLink, People } from "./parts";
import { isSaved, peopleOf } from "./rows";

/** How wide a day is, in pixels. */
const DAY = 10;
const left = (first: string, day: string) => daysBetween(first, day) * DAY;

interface BarProps {
  plan: Plan;
  first: string;
  /** Read aloud: what it is, and from when to when. */
  label: string;
  look: "project" | "open" | "done";
  /** Left out for who may only look. */
  onPick?: (press: PointerEvent, grip: Grip) => void;
  onOpen: () => void;
}

const END = "absolute inset-y-0 grid w-6 cursor-ew-resize touch-none place-items-center pointer-coarse:hidden pointer-coarse:group-focus-within/bar:grid after:h-5 after:w-1.5 after:rounded-full after:bg-control after:opacity-0 after:transition-opacity group-focus-within/bar:after:opacity-100 group-hover/bar:after:opacity-100";
const LOOK = { project: "h-3 bg-brand", open: "h-6.5 bg-brand-light", done: "h-6.5 bg-muted" };

/**
 * A mouse drags a bar or one of its ends right away. A finger taps the bar first: until then it scrolls the weeks, because
 * on a phone there is nearly always a bar under it. Chosen, a tap or Enter opens what it is of, with the two days in fields.
 */
function Bar({ plan, first, label, look, onPick, onOpen }: BarProps) {
  const { t } = useTranslation();
  const chosen = useRef(true);
  const width = (daysBetween(plan.start, plan.end) + 1) * DAY;
  const pick = (e: PointerEvent) => {
    chosen.current = !onPick || e.pointerType === "mouse" || e.currentTarget.contains(document.activeElement);
    if (chosen.current) onPick?.(e, ((e.target as HTMLElement).dataset.end as Grip | undefined) ?? "all");
  };
  const press = (button: HTMLButtonElement) => {
    if (chosen.current) onOpen();
    else button.focus(); // Safari does not do that by itself
    chosen.current = true; // a key or a screen reader gives no pointer first
  };
  return (
    // --more: how much a short bar is made wider at each side for a finger, up to 44 px.
    <div onPointerDown={pick} className="group/bar absolute inset-y-0 z-1 focus-within:z-5 hover:z-5" style={{ left: left(first, plan.start), width, "--more": `${Math.max(0, 22 - width / 2)}px` } as CSSProperties}>
      <button type="button" data-bar onClick={(e) => press(e.currentTarget)} aria-label={label} className={cx("absolute inset-y-0 -inset-x-(--more) grid items-center px-(--more) outline-none", onPick && "cursor-grab focus:touch-none active:cursor-grabbing")}>
        <span className={cx("block rounded-full ring-brand-light ring-offset-2 ring-offset-surface group-focus-within/bar:ring-2", LOOK[look])} />
      </button>
      {onPick && <span data-end="start" title={t("projects.timeline.start")} className={cx(END, "-left-[calc(var(--more)+1.25rem)]")} />}
      {onPick && <span data-end="end" title={t("projects.timeline.end")} className={cx(END, "-right-[calc(var(--more)+1.25rem)]")} />}
    </div>
  );
}

interface TimelineProps {
  /** In the order of the board. */
  projects: ProjectRow[];
  onPlan: (planned: Planned) => void;
  /** A subtask, or without one the project. */
  onOpen: (project: ProjectRow, subtask?: Subtask) => void;
}
interface RowsProps extends Omit<TimelineProps, "projects"> {
  project: ProjectRow;
  first: string;
  scroller: RefObject<HTMLElement | null>;
  /** A bar is dragged, or no longer. */
  onHold: (on: boolean) => void;
}

/** A project and its subtasks. The drag is kept here, so it draws only these rows again, and only when the bar goes to another day. */
function Rows({ project: p, first, scroller, onHold, onPlan, onOpen }: RowsProps) {
  const { t, i18n } = useTranslation();
  const [drag, setDrag] = useState<{ subtask: number | null; grip: Grip; days: number } | null>(null);
  const pick = (subtask: number | null, plan: Plan) => (press: PointerEvent, grip: Grip) => {
    let days = 0;
    follow(press, {
      sideways: scroller.current,
      start: () => onHold(true),
      move(dx) {
        if (Math.round(dx / DAY) === days) return;
        days = Math.round(dx / DAY);
        setDrag({ subtask, grip, days });
      },
      end(dropped) {
        setDrag(null);
        onHold(false);
        if (dropped && days) onPlan({ project: p.id, subtask, along: subtask === null && grip === "all", ...replan(plan, grip, days) });
      },
    });
  };
  /** Without days: this week. The button goes, and the bar that comes in its place gets the focus. */
  const plan = (subtask: number | null, row: Element) => {
    const start = mondayOf(today());
    flushSync(() => onPlan({ project: p.id, subtask, along: false, start, end: addDays(start, 6) }));
    row.querySelector<HTMLElement>("[data-bar]")!.focus();
  };
  const row = (it: { name: string; people: Person[]; done: boolean; start: string | null; end: string | null }, s: Subtask | null) => {
    const subtask = s && s.id;
    const changes = !!s && p.can.change && isSaved(s);
    const mayMove = s ? changes : p.can.lead;
    const along = drag && (drag.subtask === subtask || (drag.subtask === null && drag.grip === "all" && !it.done)) ? drag : null;
    const now = !hasPlan(it) ? null : along ? replan(it, along.grip, along.days) : it;
    // The days are next to the name, where no finger is on top of them.
    const days = now ? formatDays(now.start, now.end, i18n.language) : t("projects.noDate");
    const look = !s ? "project" : it.done ? "done" : "open";
    const name = cx("max-w-full truncate rounded-sm text-left hover:underline @max-[42rem]:leading-6", !s && "font-semibold", look === "done" && "text-muted line-through");
    return (
      <li key={subtask ?? "project"} className={cx("relative flex h-14 border-line @max-[42rem]:flex-col @max-[42rem]:border-t @min-[42rem]:h-12 @min-[42rem]:*:border-t", look === "project" && "bg-surface-2/60")}>
        <div className={cx("sticky left-0 z-10 flex items-center gap-2 @max-[42rem]:h-6 @max-[42rem]:max-w-[100cqw] @max-[42rem]:self-start @max-[42rem]:rounded-br-md @max-[42rem]:px-3 @min-[42rem]:w-(--names) @min-[42rem]:shrink-0 border-line @min-[42rem]:border-r @min-[42rem]:px-4", look === "project" ? "bg-surface-2" : "bg-surface @min-[42rem]:pl-8")}>
          <span className="flex min-w-0 flex-1 gap-x-2 leading-tight @max-[42rem]:items-baseline @min-[42rem]:flex-col">
            {changes ? <button type="button" onClick={() => onOpen(p, s)} className={name}>{it.name}</button> : <OpenLink project={p.id} className={name}>{it.name}</OpenLink>}
            <span className={cx("shrink-0 text-xs whitespace-nowrap", along ? "font-semibold text-link" : "text-muted @max-[16rem]:hidden")}>{days}</span>
          </span>
          <People people={it.people} small className="@max-[42rem]:hidden" />
        </div>
        <div className="relative flex-1 border-line">
          {now && <Bar plan={now} first={first} label={t("projects.timeline.bar", { name: it.name, start: formatDay(now.start, i18n.language), end: formatDay(now.end, i18n.language) })} look={look} onPick={mayMove && hasPlan(it) ? pick(subtask, it) : undefined} onOpen={() => onOpen(p, changes ? s : undefined)} />}
          {!now && mayMove && !it.done && (
            <button type="button" aria-label={t("projects.timeline.planOne", { name: it.name })} onClick={(e) => plan(subtask, e.currentTarget.closest("li")!)} className="sticky left-[calc(var(--names)+0.75rem)] z-1 inline-flex min-h-11 items-center rounded-md px-3 text-small font-semibold text-link hover:underline">
              <span>{t("projects.timeline.plan")}</span>
            </button>
          )}
        </div>
      </li>
    );
  };
  return (
    <ul className="contents">
      {row({ ...p, people: peopleOf(p), done: false }, null)}
      {p.column !== "later" && p.subtasks.map((s) => row({ ...s, people: s.person ? [s.person] : [] }, s))}
    </ul>
  );
}

/** The projects in time. Weeks begin on Monday; the names stay in sight while the weeks scroll. */
export function Timeline({ projects, ...rest }: TimelineProps) {
  const { t, i18n } = useTranslation();
  const scroller = useRef<HTMLDivElement>(null);
  const now = today();
  /** What was there when a drag began, as on the board. */
  const [held, setHeld] = useState<ProjectRow[] | null>(null);
  const shown = held ?? projects;
  const { first, weeks } = range(shown.flatMap((p) => [p, ...p.subtasks]).filter(hasPlan), now);
  // It opens with today on the left, one week before it. When the weeks begin earlier after that, the same weeks stay in sight.
  const began = useRef<string>(null);
  useLayoutEffect(() => {
    const box = scroller.current!;
    box.scrollLeft = began.current ? box.scrollLeft + left(first, began.current) : left(first, now) - 7 * DAY;
    began.current = first;
  }, [first]);
  const month = (day: string) => new Intl.DateTimeFormat(i18n.language, { month: "short", timeZone: "UTC" }).format(Date.parse(day));
  return (
    <div className="@container rounded-lg border border-line bg-surface shadow-card">
      <div ref={scroller} className="relative max-h-[calc(100dvh-7rem)] scroll-pt-14 scroll-pl-(--names) overflow-auto overscroll-x-contain rounded-lg [--names:0px] @min-[42rem]:[--names:18.5rem]">
        <div className="relative" style={{ width: `calc(var(--names) + ${weeks * 7 * DAY}px)`, backgroundImage: "linear-gradient(to right, var(--brand-border) 1px, transparent 1px)", backgroundSize: `${7 * DAY}px 100%`, backgroundPosition: "var(--names) 0" }}>
          <div className="sticky top-0 z-20 flex h-12 bg-surface text-xs text-muted">
            <span className="sticky left-0 z-10 flex w-(--names) shrink-0 items-end overflow-hidden border-line bg-surface pb-1.5 @min-[42rem]:border-r @min-[42rem]:px-4">{t("projects.timeline.week")}</span>
            <div aria-hidden className="relative flex-1">
              {monthsIn(first, weeks).map((day) => <span key={day} className="absolute top-1.5 pl-1.5 font-semibold text-fg" style={{ left: left(first, day) }}>{month(day)}</span>)}
              {Array.from({ length: weeks }, (_, i) => <span key={i} className="absolute bottom-1.5 pl-1.5 font-mono" style={{ left: i * 7 * DAY }}>{weekOf(addDays(first, i * 7))}</span>)}
            </div>
          </div>
          {shown.map((p) => <Rows key={p.id} project={p} first={first} scroller={scroller} onHold={(on) => setHeld(on ? shown : null)} {...rest} />)}
          <span aria-hidden className="pointer-events-none absolute top-12 bottom-0 w-0.5 bg-accent" style={{ left: `calc(var(--names) + ${left(first, now) + DAY / 2}px)` }} />
        </div>
      </div>
    </div>
  );
}

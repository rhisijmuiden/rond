import { Chip, cx } from "@rond/ui";
import { ArrowDown, ArrowUp, ArrowUp as Vote, GripVertical } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { ProjectRow } from "../../shared/projects/contract";
import { Meta, OpenLink, People, ProjectRing, SMALL, useVotes } from "./parts";
import { peopleOf } from "./rows";
import { Subtasks, type SubtaskActions } from "./Subtasks";

interface Props extends SubtaskActions {
  project: ProjectRow;
  open: boolean;
  /** First or last of all: there is nothing above or below it. */
  first: boolean;
  last: boolean;
  /** Left out for who may only look: no dots and no arrows. */
  onStep?: (by: -1 | 1) => void;
  onFold: () => void;
  /** Just made here: it lights up. */
  fresh?: boolean;
}

/** The button with the comments, on the board and on "Have your say". */
export function TalkButton({ project: p, className }: { project: ProjectRow; className?: string }) {
  const { t } = useTranslation();
  const count = p.comments;
  return (
    <OpenLink project={p.id} talk className={cx(SMALL, "gap-2 whitespace-nowrap", className)}>
      {p.news && <span aria-hidden className="size-2 rounded-full bg-brand" />}
      <span>{count ? t("projects.comments", { count }) : t("projects.react")}{p.news && <span className="sr-only">, {t("status.news")}</span>}<span className="sr-only">: {p.name}</span></span>
    </OpenLink>
  );
}

/** One project on the board. A mouse grabs it by its head, a finger by the dots, so a finger on the rest scrolls the page. */
export function ProjectCard({ project: p, open, first, last, onStep, onFold, fresh, ...actions }: Props) {
  const { t } = useTranslation();
  const votes = useVotes();
  const people = peopleOf(p);
  const list = open && p.subtasks.length > 0;
  /** With the arrows or "Hidden" next to the buttons it needs a wider card. */
  const full = Boolean(onStep) || p.hidden;
  return (
    <li data-part={p.id} className="@container relative rounded-lg border border-line bg-surface p-4.5 shadow-card group-data-dragging/board:transition-transform data-lifted:z-10 data-lifted:transition-none! data-lifted:will-change-transform data-lifted:shadow-float data-lifted:ring-2 data-lifted:ring-brand-light">
      {fresh && <span aria-hidden className="arrived pointer-events-none absolute inset-0 rounded-lg" />}
      <div data-head className={cx("relative -mx-4.5 -mt-4.5 grid grid-cols-[auto_minmax(0,1fr)_auto_auto] px-4.5 pt-4.5 pb-3 @max-[20rem]:-mx-3.5 @max-[20rem]:px-3.5", onStep && "pr-1.5! select-none pointer-fine:cursor-grab")}>
        <span className="row-span-2 mr-3.5 self-center @max-[20rem]:mr-3 @max-[20rem]:*:size-11 @max-[11rem]:hidden"><ProjectRing project={p} size={50} /></span>
        <h3 className="col-start-2 self-end font-sans text-base leading-snug font-semibold [overflow-wrap:anywhere] hyphens-auto"><OpenLink project={p.id} className="rounded-sm hover:underline">{p.name}</OpenLink></h3>
        <People people={people} className="row-span-2 ml-2 self-center @max-[20rem]:hidden" />
        {/* On a narrow card the line below the name runs on under the dots. */}
        {onStep && (
          <span data-grip aria-hidden title={t("order.drag")} className="col-start-4 row-span-2 row-start-1 grid size-11 touch-none place-items-center self-center rounded-md text-muted [-webkit-touch-callout:none] active:bg-surface-2 @max-[20rem]:-mt-3 @max-[20rem]:self-start">
            <GripVertical className="size-5" strokeWidth={1.8} />
          </span>
        )}
        <p className="col-start-2 self-start text-small text-muted @max-[20rem]:-col-end-1"><Meta project={p} /></p>
      </div>
      {/* Closed, and with room for it, everything is in one row: an iPad that stands up shows nearly the whole board like that. */}
      <div className={cx("relative gap-1.5", !list && (full ? "@min-[28rem]:flex" : "@min-[20rem]:flex"))}>
        <div className="flex flex-1 flex-wrap items-center gap-1.5">
          <People people={people} className="mr-0.5 @min-[20rem]:hidden" />
          <Chip><span aria-hidden className="flex items-center gap-1 @min-[20rem]:hidden"><Vote className="size-3.5" />{p.votes}</span><span className="@max-[20rem]:sr-only">{votes(p)}</span></Chip>
          {p.hidden && <Chip tone="warn">{t("projects.hidden")}</Chip>}
          <TalkButton project={p} className="ml-auto" />
        </div>
        {list && <div className="mt-3.5"><Subtasks project={p} {...actions} /></div>}
        <div className={cx("mt-3.5 flex flex-wrap items-center justify-end gap-1.5", !list && (full ? "@min-[28rem]:mt-0" : "@min-[20rem]:mt-0"))}>
          {p.subtasks.length > 0 ? (
            <button type="button" aria-expanded={open} onClick={onFold} className={cx(SMALL, "mr-auto text-sm")}>
              <span>{open ? t("projects.fold") : t("projects.subtasks", { count: p.subtasks.length })}</span>
            </button>
          ) : (
            actions.onOpen && <OpenLink project={p.id} className={cx(SMALL, "mr-auto text-sm")}>{t("projects.addSubtasks")}</OpenLink>
          )}
          {onStep && (
            <span className="flex gap-1.5">
              {([-1, 1] as const).map((by) => {
                const Icon = by < 0 ? ArrowUp : ArrowDown;
                return (
                  <button
                    key={by}
                    type="button"
                    data-step={by}
                    aria-label={t(by < 0 ? "projects.higherOf" : "projects.lowerOf", { name: p.name })}
                    title={t(by < 0 ? "projects.higher" : "projects.lower")}
                    aria-disabled={(by < 0 ? first : last) || undefined}
                    onClick={() => onStep(by)}
                    // touch-manipulation: or Safari zooms in on two quick taps.
                    className={cx(SMALL, "w-11 touch-manipulation px-0 aria-disabled:opacity-40")}
                  >
                    <Icon className="size-5" strokeWidth={1.8} aria-hidden />
                  </button>
                );
              })}
            </span>
          )}
        </div>
      </div>
    </li>
  );
}

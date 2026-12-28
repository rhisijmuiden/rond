import { Button, cx } from "@rond/ui";
import { Plus } from "lucide-react";
import { useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { useTranslation } from "react-i18next";
import type { ProjectRow, Subtask } from "../../shared/projects/contract";
import { COLUMNS, moved, step, type Column, type Move } from "../../shared/projects/places";
import { glide, lift } from "./lift";
import { ProjectCard } from "./ProjectCard";

interface Props {
  /** In their order. */
  projects: ProjectRow[];
  /** Show it right away: the card glides from where it was let go to where it is after this. Left out for who may only look, as `onNew`. */
  onMove?: (move: Move) => void;
  onNew?: (column: Column) => void;
  onTick: (project: ProjectRow, subtask: Subtask, done: boolean) => void;
  onOpen: (project: ProjectRow, subtask: Subtask) => void;
  /** The one that was made here just now. */
  fresh?: number;
}

/** The projects in three columns. Left and top come first: people drag a card, or walk it through that order with its arrows. */
export function Board({ projects, onMove, onNew, onTick, onOpen, fresh }: Props) {
  const { t } = useTranslation();
  const board = useRef<HTMLDivElement>(null);
  const slot = useRef<HTMLDivElement>(null);
  /** What was there when a drag began. News waits until it is over, so nothing moves under the finger. */
  const [held, setHeld] = useState<ProjectRow[] | null>(null);
  const [opened, setOpened] = useState<Record<number, boolean>>({});
  const [said, setSaid] = useState("");
  /** Three columns next to each other. Below each other the cards begin closed, or Next is four screens down. */
  const [wide, setWide] = useState(true);
  useLayoutEffect(() => {
    const look = () => setWide(getComputedStyle(board.current!).gridTemplateColumns.includes(" "));
    const watcher = new ResizeObserver(look);
    watcher.observe(board.current!);
    look();
    return () => watcher.disconnect();
  }, []);
  const shown = held ?? projects;
  const isOpen = (p: ProjectRow) => opened[p.id] ?? (wide && p.column === "now");
  const fold = (p: ProjectRow, open: boolean) => setOpened((all) => ({ ...all, [p.id]: open }));

  const put = (move: Move) => {
    const project = projects.find((p) => p.id === move.id);
    if (!project || !onMove) return; // somebody else took it away during the drag
    fold(project, isOpen(project)); // it does not unfold because it lands in another column
    onMove(move);
    const there = moved(projects, move).filter((p) => p.column === move.column);
    setSaid(t("projects.moved", { name: project.name, column: t(`projects.column.${move.column}`), place: there.findIndex((p) => p.id === move.id) + 1, total: there.length }));
  };
  // What was made here is told as well.
  const made = projects.find((p) => p.id === fresh);
  const [told, setTold] = useState(fresh);
  if (made && told !== fresh) {
    setTold(fresh);
    const there = projects.filter((p) => p.column === made.column);
    setSaid(t("projects.moved", { name: made.name, column: t(`projects.column.${made.column}`), place: there.indexOf(made) + 1, total: there.length }));
  }
  // A drag ends with what is there by then, not with what was there when it began.
  const latest = useRef(put);
  useLayoutEffect(() => void (latest.current = put));

  const pick = (e: PointerEvent) => {
    const grip = (e.target as Element).closest(e.pointerType === "mouse" ? "[data-grip], [data-head]" : "[data-grip]");
    if (!grip) return;
    lift(e, grip.closest<HTMLElement>("[data-part]")!, board.current!, slot.current!, {
      onStart: () => setHeld(shown),
      onEnd: (move) => {
        setHeld(null);
        if (move) latest.current(move);
      },
    });
  };
  const walked = useRef({ id: 0, at: 0 });
  const walk = (id: number, by: -1 | 1) => {
    // The second press of a double click, on the card that is there now that the other one has moved away.
    if (walked.current.id !== id && performance.now() - walked.current.at < 500) return;
    const move = step(projects, id, by);
    if (!move) return;
    walked.current = { id, at: performance.now() };
    glide(board.current!, id, () => put(move), true); // pressed again at the same spot, it goes on
    board.current!.querySelector<HTMLElement>(`[data-part="${id}"] [data-step="${by}"]`)!.focus(); // in another column it is a new button
  };

  const order = COLUMNS.flatMap((c) => shown.filter((p) => p.column === c));
  return (
    <div className="@container">
      <div ref={board} onPointerDown={onMove && pick} className="group/board relative grid content-start gap-x-5 gap-y-7 data-dragging:cursor-grabbing data-dragging:[overflow-anchor:none] @max-[56rem]:gap-x-4 @min-[42rem]:grid-cols-3">
        {COLUMNS.map((column) => {
          const here = order.filter((p) => p.column === column);
          return (
            <section key={column} aria-labelledby={`column-${column}`} className="min-w-0">
              <header data-part={column} className={cx("mb-3 flex flex-wrap items-baseline gap-x-2.5 border-b-3 pb-1.5 group-data-dragging/board:transition-transform", column === "now" ? "border-brand" : "border-line")}>
                <h2 id={`column-${column}`} className="text-lg">{t(`projects.column.${column}`)}</h2>
                <p className="text-small text-muted">{t(`projects.hint.${column}`)}</p>
              </header>
              <ul data-column={column} className="peer flex flex-col gap-3">
                {here.map((p) => (
                  <ProjectCard
                    key={p.id}
                    project={p}
                    fresh={p.id === fresh}
                    open={isOpen(p)}
                    first={p === order[0]}
                    last={p === order.at(-1)}
                    onStep={onMove && ((by) => walk(p.id, by))}
                    onFold={() => fold(p, !isOpen(p))}
                    onTick={p.can.tick ? (s, done) => onTick(p, s, done) : undefined}
                    onOpen={p.can.change ? (s) => onOpen(p, s) : undefined}
                  />
                ))}
              </ul>
              {onNew ? (
                <div data-part={`new-${column}`} className="mt-3 group-data-dragging/board:transition-transform peer-empty:mt-0">
                  <Button variant={order.length ? "ghost" : column === "now" ? "primary" : "secondary"} icon={<Plus className="size-4.5" aria-hidden />} onClick={() => onNew(column)} className={cx("w-full", order.length > 0 && "border-dashed border-control/70!")}>
                    {t("projects.new.button")}<span className="sr-only">: {t(`projects.column.${column}`)}</span>
                  </Button>
                </div>
              ) : (
                !here.length && <p className="rounded-lg border border-dashed border-line px-4 py-6 text-center text-small text-muted">{t("projects.none")}</p>
              )}
            </section>
          );
        })}
        <div ref={slot} aria-hidden className="absolute top-0 left-0 hidden rounded-lg border-2 border-dashed border-brand-light bg-brand-soft group-data-dragging/board:block" />
      </div>
      <p aria-live="polite" className="sr-only">{said}</p>
    </div>
  );
}

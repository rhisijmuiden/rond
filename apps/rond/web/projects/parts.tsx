import { Alert, Avatar, Chip, Ring, cx, useErrorText } from "@rond/ui";
import { ArrowUp } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useNavigate, useSearchParams, type LinkProps } from "react-router-dom";
import type { Kind, Person, ProjectRow } from "../../shared/projects/contract";
import { formatDay, today } from "../../shared/projects/days";
import { Faces } from "../tickets/parts";
import { vote } from "./actions";
import { isUnsure, type Problem, type Step } from "./store";

/** A button inside a card: quieter than `Button`, and large enough for a finger. */
export const SMALL = "inline-flex min-h-11 items-center justify-center rounded-md border border-line bg-surface px-3.5 text-small font-semibold transition-colors hover:border-brand-light";

/** How much is done. At nothing it shows where it begins, as with a new ticket. */
export const ProjectRing = ({ project: { subtasks: all, doneAt }, size }: { project: ProjectRow; size?: number }) => (
  <Ring value={doneAt ? 1 : all.length ? Math.max(0.04, all.filter((s) => s.done).length / all.length) : 0} size={size} className="max-md:shrink-0" />
);

/** Three faces, or two and "+10". */
export const People = ({ people, small, className }: { people: Person[]; small?: boolean; className?: string }) => (
  <span className={cx("flex shrink-0", className)} title={people.map((p) => p.name).join(", ")}>
    <Faces people={people} max={3} className={small ? "size-6 text-[0.625rem]" : "size-7 text-[0.6875rem]"} />
  </span>
);

/** Open, or ticked off. `still`: for who cannot tick it, an open one is a dot and not something to press. */
export const Circle = ({ done, still }: { done: boolean; still?: boolean }) => <span aria-hidden className={cx("rounded-full", !done && still ? "size-2 bg-control" : "size-[18px] border-2", done ? "border-[5px] border-brand" : "border-control")} />;

/** What did not work, at the top of the window until somebody closes it. */
export function Problems({ problems, close, className }: { problems: Problem[]; close: (text: string) => void; className: string }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  if (!problems.length) return null;
  return (
    <div className={cx("sticky z-30 space-y-2", className)}>
      {problems.map(({ name, text, error }) => (
        <Alert key={text} tone="bad" onClose={() => close(text)} className="shadow-float">
          {isUnsure(error) ? t("sending.unsure", { title: name }) : text} {errorText(error)}
        </Alert>
      ))}
    </div>
  );
}

/** Draws the page again when a new day begins: it can be open for a week, and what is late or today changes then. */
export function useNewDay() {
  const [, setDay] = useState(today);
  useEffect(() => {
    const timer = setInterval(() => setDay(today()), 60_000);
    return () => clearInterval(timer);
  }, []);
}

/** Who does a subtask. A dashed place when nobody does, and nothing in it when it is done all the same. */
export function Face({ person, done }: { person: Person | null; done: boolean }) {
  const { t } = useTranslation();
  if (!person && done) return <span className="size-6 shrink-0" />;
  if (!person) return <span title={t("projects.subtask.nobody")} className="size-6 shrink-0 rounded-full border-2 border-dashed border-control/70"><span className="sr-only">{t("projects.subtask.nobody")}</span></span>;
  return <span title={person.name} className="flex shrink-0"><Avatar id={person.id} name={person.name} className="size-6 text-[0.625rem]" /><span className="sr-only">{person.name}</span></span>;
}

const TONE = { task: "neutral", bug: "bad", feature: "info" } as const;
export function KindChip({ kind }: { kind: Kind }) {
  const { t } = useTranslation();
  return <Chip tone={TONE[kind]}>{t(`projects.subtask.kinds.${kind}`)}</Chip>;
}

/** "klaar 26 feb", and in plain words when that day has passed: then "klaar" would say that it is finished. */
export function When({ end, done }: { end: string | null; done?: boolean }) {
  const { t, i18n } = useTranslation();
  if (!end) return t("projects.noDate");
  const late = !done && end < today();
  return <span className={cx(late && "font-semibold text-fg")}>{t(late ? "projects.late" : "projects.due", { day: formatDay(end, i18n.language) })}</span>;
}
/** "1 van 4 rond · klaar 26 feb". */
export function Meta({ project: p }: { project: ProjectRow }) {
  const { t, i18n } = useTranslation();
  if (p.doneAt) return t("projects.finished", { day: formatDay(today(new Date(p.doneAt)), i18n.language) });
  const count = p.subtasks.length;
  return <>{count > 0 && `${t("projects.done", { done: p.subtasks.filter((s) => s.done).length, count })} · `}<When end={p.end} /></>;
}

/** What opens a project: `?open=12`, so a link works and Back closes it. With `talk` it opens at the discussion. */
export function OpenLink({ project, talk, ...link }: Omit<LinkProps, "to" | "state"> & { project: number; talk?: boolean }) {
  const [params] = useSearchParams();
  return <Link {...link} to={{ search: `?${new URLSearchParams({ ...Object.fromEntries(params), open: String(project) })}` }} state={{ here: true, talk }} />;
}
export function useOpened() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const state = useLocation().state as { here?: boolean; talk?: boolean } | null;
  return {
    /** 0: something that no project can have. */
    id: params.has("open") ? (/^[1-9]\d{0,14}$/.test(params.get("open")!) ? Number(params.get("open")) : 0) : null,
    talk: !!state?.talk,
    open: (id: number) => setParams({ ...Object.fromEntries(params), open: String(id) }, { state: { here: true } }),
    // Closing is going back, or else Back opens every project again that was closed. Not for who came in by a link.
    close: () => (state?.here ? navigate(-1) : setParams((now) => (now.delete("open"), now), { replace: true })),
  };
}

export function useVotes() {
  const { t } = useTranslation();
  return (p: ProjectRow) => t("projects.votes", { count: p.votes });
}
/** One vote, that can be taken back. `run` does it, and says it when that fails. */
export function Vote({ project: p, run }: { project: ProjectRow; run: (step: Step) => void }) {
  const { t } = useTranslation();
  const votes = useVotes();
  return (
    <button type="button" aria-pressed={p.voted} aria-label={`${t("projects.vote", { name: p.name })}, ${votes(p)}`} onClick={() => run(vote(p))} className={cx("grid min-h-15 w-14 shrink-0 place-content-center justify-items-center rounded-md border text-[0.9375rem] leading-tight font-bold transition-colors", p.voted ? "border-transparent bg-brand text-white hover:bg-brand-dark" : "border-line hover:border-brand-light")}>
      <ArrowUp className="size-4.5" strokeWidth={1.8} aria-hidden />
      <span className="tabular-nums">{p.votes}</span>
    </button>
  );
}

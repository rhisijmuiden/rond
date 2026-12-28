import { Button, Chip, Dialog, Input, LoadFailed, Pill, useSession } from "@rond/ui";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { Comment, ProjectRow, Subtask } from "../../shared/projects/contract";
import { formatDay, formatDays } from "../../shared/projects/days";
import { COLUMNS, into } from "../../shared/projects/places";
import { hasPlan, replan } from "../../shared/projects/plan";
import { useBy } from "../software/parts";
import { useListOf } from "../tickets/parts";
import { addSubtask, hide, leave, move, plan as planStep, reopen, take, tick } from "./actions";
import { NAME } from "./form";
import { EditProject, EditSubtask, FinishProject, ShowProject } from "./forms";
import { Meta, OpenLink, People, ProjectRing, Problems, Vote, useOpened } from "./parts";
import { peopleOf } from "./rows";
import { PROJECTS, projectUrl, useOne, useRun, type Step } from "./store";
import { Subtasks } from "./Subtasks";
import { Talk } from "./Talk";

/** One line, and Enter: five subtasks in half a minute. Who and when come later, in the subtask itself. */
function NewSubtask({ onAdd }: { onAdd: (name: string) => void }) {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const add = () => {
    if (name.trim()) (onAdd(name.trim()), setName(""));
    field.current!.focus();
  };
  return (
    <form onSubmit={(e) => (e.preventDefault(), add())} className="flex flex-wrap gap-2.5 border-t border-line py-3.5">
      <div className="min-w-0 flex-1 basis-40"><Input ref={field} value={name} maxLength={NAME} onChange={(e) => setName(e.target.value)} aria-label={t("projects.subtask.new")} placeholder={t("projects.subtask.new")} /></div>
      <Button type="submit" variant="secondary" className="min-h-[46px]">{t("projects.subtask.add")}</Button>
    </form>
  );
}

/** Not there, taken away, or hidden: the same words, so nobody finds out that a hidden project exists. */
function Missing({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  return <Dialog title={t("projects.missing")} onClose={onClose} footer={<Button variant="secondary" onClick={onClose} data-autofocus>{t("common.close")}</Button>}>{t("projects.missingText")}</Dialog>;
}

/** One thing about a project with what you can do about it. */
const Row = ({ title, text, children }: { title: string; text: ReactNode; children?: ReactNode }) => (
  <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5 border-t border-line py-3.5">
    <div className="min-w-0 flex-1 basis-52">
      <h3 className="font-sans font-semibold">{title}</h3>
      <div className="text-small text-muted">{text}</div>
    </div>
    <div className="flex flex-wrap gap-1.5">{children}</div>
  </div>
);

interface Props {
  project: ProjectRow;
  /** All of the board, for its place there. */
  projects: ProjectRow[];
  /** undefined: not loaded yet. */
  comments?: Comment[];
  failed: boolean;
  onRetry: () => unknown;
  /** Open at the discussion. */
  talk: boolean;
  onClose: () => void;
}

/** One project: what everybody may read and say, and below the subtasks what a lead can do about it. */
function Project({ project: p, projects, comments, failed, onRetry, talk, onClose }: Props) {
  const { t, i18n } = useTranslation();
  const { user } = useSession();
  const listOf = useListOf();
  const by = useBy();
  const [open, setOpen] = useState<"edit" | "finish" | "show" | Subtask | null>(null);
  const { run: start, add, problems, close: closeProblem } = useRun();
  const run = (step: Step, name = p.name) => start(step, name, t("projects.notSaved", { name }));
  const close = () => setOpen(null);
  /** The one that is open in a form. Taken away meanwhile, its form goes as well. */
  const subtask = open && typeof open === "object" && p.subtasks.find((s) => s.id === open.id);

  // Put in another column from here, its card on the board is a new one: that gets the focus when this closes.
  useEffect(() => () => void setTimeout(() => document.activeElement?.matches("main, body") && document.querySelector<HTMLElement>(`[data-part="${p.id}"] h3 a`)?.focus()), [p.id]);

  const people = peopleOf(p);
  const on = !p.doneAt;
  const works = on && p.can.tick;
  const changes = on && p.can.change;
  const leads = on && p.can.lead;
  const board = projects.some((one) => one.id === p.id) ? projects : [...projects, p]; // just put back: the board hears it in a moment
  const here = board.filter((one) => one.column === p.column);
  const late = p.end ? p.subtasks.filter((s) => !s.done && s.end && s.end > p.end!) : [];
  const plan = hasPlan(p) ? p : null;
  const shift = (days: number) => plan && run(planStep({ project: p.id, subtask: null, along: true, ...replan(plan, "all", days) }));
  return (
    <Dialog
      wide="full"
      title={p.name}
      atTitle={!talk}
      onClose={onClose}
      before={<ProjectRing project={p} size={64} />}
      under={
        <>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-small text-muted"><p><Meta project={p} /></p>{p.hidden && <Chip tone="warn">{t("projects.hidden")}</Chip>}</div>
          {people.length > 0 && <p className="text-small text-muted">{t("projects.with", { names: listOf(people) })}</p>}
          {p.from && <p className="text-small"><OpenLink to="/say" idea={p.from.id} className="font-semibold text-link underline underline-offset-3">{by(p.from)}</OpenLink></p>}
        </>
      }
      after={<span className="flex shrink-0 items-center gap-4"><People people={people} className="max-md:hidden" />{on && <Vote project={p} run={run} />}</span>}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} className="mr-auto">{t("common.close")}</Button>
          {leads && <Button variant="secondary" onClick={() => setOpen("edit")}>{t("projects.change")}</Button>}
          {leads ? (
            <Button variant={p.subtasks.length && p.subtasks.every((s) => s.done) ? "primary" : "secondary"} onClick={() => setOpen("finish")}>{t("projects.finish")}</Button>
          ) : (
            p.can.lead && <Button variant="secondary" onClick={() => run(reopen(p))}>{t("projects.reopen")}</Button>
          )}
        </>
      }
    >
      <Problems problems={problems} close={closeProblem} className="top-0 mb-4" />
      {p.about && <p className="mb-5 max-w-prose whitespace-pre-wrap">{p.about}</p>}
      <div className="grid gap-x-8 gap-y-7 md:grid-cols-2">
        <div className="min-w-0">
          <h3 className="mb-2 font-sans font-semibold">{t("projects.subtasks")}</h3>
          {p.subtasks.length === 0 && !changes && <p className="mb-4 text-small text-muted">{t("projects.noSubtasks")}</p>}
          <Subtasks
            project={p}
            full
            onTick={works ? (s, done) => run(tick(p, s, done), s.name) : undefined}
            onOpen={changes ? setOpen : undefined}
            onTake={works ? (s) => run(take(p, s, { id: user!.id, name: user!.displayName || user!.username }), s.name) : undefined}
          />
          {changes && <NewSubtask onAdd={(name) => run(addSubtask(p, name), name)} />}
          {leads && (
            <>
              <Row title={t(p.hidden ? "projects.hiddenProject" : "projects.visible")} text={t(p.hidden ? "projects.hiddenText" : "projects.visibleText")}>
                <Button size="sm" className="min-h-11" variant="secondary" onClick={() => (p.hidden ? setOpen("show") : run(hide(p)))}>{t(p.hidden ? "projects.show" : "projects.hide")}</Button>
              </Row>
              <Row title={t("projects.place")} text={<span aria-live="polite">{t("projects.placeText", { column: t(`projects.column.${p.column}`), place: here.findIndex((one) => one.id === p.id) + 1, total: here.length })}</span>}>
                {COLUMNS.map((c) => <Pill key={c} on={c === p.column} onClick={() => c !== p.column && run(move(into(board, p.id, c)))} className="min-h-11">{t(`projects.column.${c}`)}</Pill>)}
              </Row>
              <Row title={t("projects.plan")} text={<span aria-live="polite">{plan ? t("projects.planText", { days: formatDays(plan.start, plan.end, i18n.language) }) : t("projects.planNone")}{late.length > 0 && <span className="block font-semibold text-fg">{t("projects.past", { count: late.length, day: formatDay(late.map((s) => s.end!).sort().at(-1)!, i18n.language) })}</span>}</span>}>
                {plan ? (
                  <>
                    <Button size="sm" className="min-h-11" variant="secondary" onClick={() => shift(-7)}>{t("projects.earlier")}</Button>
                    <Button size="sm" className="min-h-11" variant="secondary" onClick={() => shift(7)}>{t("projects.later")}</Button>
                  </>
                ) : (
                  <Button size="sm" className="min-h-11" variant="secondary" onClick={() => setOpen("edit")}>{t("projects.giveDate")}</Button>
                )}
              </Row>
            </>
          )}
          {on && p.can.leave && (
            <Row title={t("projects.youHelp")} text={t("projects.youHelpText")}>
              <Button size="sm" className="min-h-11" variant="secondary" onClick={() => run(leave(p, user!.id))}>{t("projects.leave")}</Button>
            </Row>
          )}
        </div>
        <Talk about={{ url: projectUrl(p.id), draft: `comment.${p.id}`, open: { open: p.id }, title: p.name, hidden: p.hidden, erase: p.can.erase }} comments={comments} failed={failed} onRetry={onRetry} here={talk} />
      </div>
      {open === "edit" && <EditProject project={p} onClose={close} onGone={onClose} />}
      {open === "finish" && <FinishProject project={p} onClose={close} />}
      {open === "show" && <ShowProject project={p} onClose={close} />}
      {subtask && <EditSubtask project={p} subtask={subtask} onClose={close} onLost={(error) => add({ name: subtask.name, text: t("projects.notSaved", { name: subtask.name }), error })} />}
    </Dialog>
  );
}

/** The project that is in the address, on top of any page. */
export function OpenedProject({ projects, done = [] }: { /** On the board. */ projects: ProjectRow[]; done?: ProjectRow[] }) {
  const { t } = useTranslation();
  const { id, talk, close } = useOpened();
  const { row: project, full, missing, failed, refresh } = useOne(PROJECTS, id, [...projects, ...done]);
  if (id === null) return null;
  if (project) return <Project key={id} project={project} projects={projects} comments={full?.comments} failed={failed} onRetry={refresh} talk={talk} onClose={close} />;
  if (missing || id === 0) return <Missing onClose={close} />;
  if (!failed) return null; // on its way
  return <Dialog title={t("projects.title")} onClose={close} footer={<Button variant="secondary" onClick={close}>{t("common.close")}</Button>}><LoadFailed onRetry={refresh} /></Dialog>;
}

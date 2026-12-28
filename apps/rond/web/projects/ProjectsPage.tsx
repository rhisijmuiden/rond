import { Button, Card, Chip, LoadFailed, Loading, PageHeader, Ring, cx, hasRole, useSession } from "@rond/ui";
import { Plus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import type { ProjectRow, Subtask } from "../../shared/projects/contract";
import type { Column } from "../../shared/projects/places";
import { move, plan, tick as tickOff } from "./actions";
import { Board } from "./Board";
import { EditSubtask, NewProject } from "./forms";
import { Circle, Meta, OpenLink, People, Problems, ProjectRing, SMALL, When, useNewDay, useOpened, useVotes } from "./parts";
import { OpenedProject } from "./Project";
import { TalkButton } from "./ProjectCard";
import { peopleOf } from "./rows";
import { useProjects, useRun } from "./store";
import { Timeline } from "./Timeline";

const VIEWS = { board: "/projects", time: "/projects/timeline", done: "/projects/done" } as const;
type View = keyof typeof VIEWS;

/** What this person still has to do, soonest first. Only when there is something. */
function Mine({ projects, onTick, onOpen }: { projects: ProjectRow[]; onTick: (p: ProjectRow, s: Subtask, done: boolean) => void; onOpen: (p: ProjectRow, s: Subtask) => void }) {
  const { t } = useTranslation();
  const { user } = useSession();
  const [all, setAll] = useState(false);
  /** Just ticked off here: it stays until somebody leaves, or the wrong one cannot be taken back. */
  const [ticked, setTicked] = useState(new Set<number>());
  const rows = projects.flatMap((project) => project.subtasks.filter((s) => s.person?.id === user!.id && !s.ticket && (!s.done || ticked.has(s.id))).map((subtask) => ({ project, subtask })));
  rows.sort((a, b) => (a.subtask.end ?? "9").localeCompare(b.subtask.end ?? "9"));
  if (!rows.length) return null;
  return (
    <section aria-labelledby="mine" className="@container mb-7">
      <div className="mb-3 flex min-h-8 items-center justify-between gap-3">
        <h2 id="mine" className="text-lg">{t("projects.mine")}</h2>
        {rows.length > 3 && !all && <button type="button" onClick={() => setAll(true)} className="-my-2 min-h-11 rounded-md px-2 font-semibold text-link hover:underline"><span>{t("projects.mineAll", { count: rows.length })}</span></button>}
      </div>
      <ul className="grid gap-3 @min-[42rem]:grid-cols-3 @min-[42rem]:gap-x-5 @max-[56rem]:gap-x-4">
        {(all ? rows : rows.slice(0, 3)).map(({ project: p, subtask: s }) => (
          <li key={s.id} className="flex items-center gap-1 rounded-lg border border-line bg-surface py-1.5 pr-4 pl-1.5 shadow-card">
            <button type="button" aria-pressed={s.done} aria-label={t("projects.subtask.tick", { name: s.name })} onClick={() => (setTicked((now) => new Set(now).add(s.id)), onTick(p, s, !s.done))} className="grid size-11 shrink-0 place-items-center rounded-md">
              <Circle done={s.done} />
            </button>
            <button type="button" onClick={() => onOpen(p, s)} className="group/row min-w-0 flex-1 py-1 text-left [overflow-wrap:anywhere]">
              <span className={cx("block leading-snug font-semibold group-hover/row:underline", s.done && "text-muted line-through")}>{s.name}</span>
              <span className="block text-small text-muted">{p.name}{s.end && !s.done && <> · <When end={s.end} /></>}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Done({ projects }: { projects: ProjectRow[] }) {
  const { t } = useTranslation();
  const votes = useVotes();
  if (!projects.length) return <p className="py-10 text-center text-muted">{t("projects.noneDone")}</p>;
  return (
    <Card className="px-5 md:px-6">
      <ul className="divide-y divide-line">
        {projects.map((p) => (
          <li key={p.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-4">
            <ProjectRing project={p} size={40} />
            <div className="min-w-0 flex-1 basis-48 [overflow-wrap:anywhere]">
              <h2 className="font-sans text-base leading-snug font-semibold"><OpenLink project={p.id} className="rounded-sm hover:underline">{p.name}</OpenLink></h2>
              <p className="text-small text-muted"><Meta project={p} /></p>
            </div>
            <Chip>{votes(p)}</Chip>
            {p.hidden && <Chip tone="warn">{t("projects.hidden")}</Chip>}
            <People people={peopleOf(p)} />
            <TalkButton project={p} className="ml-auto" />
          </li>
        ))}
      </ul>
    </Card>
  );
}

function ProjectsPage({ view }: { view: View }) {
  const { t } = useTranslation();
  const { user } = useSession();
  const { projects: all, done, failed, refresh } = useProjects({ done: view === "done" });
  const opened = useOpened();
  const { run, add, problems, close } = useRun();
  useNewDay();
  /** The column of a new project, or the number of the subtask that is open. */
  const [form, setForm] = useState<Column | number | null>(null);
  const [fresh, setFresh] = useState<number>();

  const projects = all ?? [];
  // The server says it with every project. Before the first one there is only the role.
  const leads = projects.length ? projects.some((p) => p.can.lead) : hasRole(user, "lead");
  const empty = !!all && !projects.length;
  const tick = (p: ProjectRow, s: Subtask, on: boolean) => run(tickOff(p, s, on), s.name, t("projects.notSaved", { name: s.name }));
  const open = (_: ProjectRow, s: Subtask) => setForm(s.id);
  const inForm = projects.flatMap((p) => p.subtasks.map((s) => ({ project: p, subtask: s }))).find(({ subtask }) => subtask.id === form);

  const intro =
    view === "done" ? t("projects.intro.done")
    : empty ? t(leads ? "projects.first" : "projects.firstStaff")
    : view === "time" ? t("projects.intro.time")
    : <><span className="@max-[42rem]:hidden">{t("projects.intro.wide")}</span><span className="@min-[42rem]:hidden">{t("projects.intro.narrow")}</span>{leads && ` ${t("projects.intro.drag")}`}</>;
  return (
    <div className="@container">
      <PageHeader
        title={t("projects.title")}
        description={all && intro}
        actions={
          <nav aria-label={t("projects.view")} className="flex flex-wrap gap-2.5">
            {(Object.keys(VIEWS) as View[]).map((v) => (
              <Link key={v} to={VIEWS[v]} aria-current={v === view ? "page" : undefined} className={cx(SMALL, "min-h-10", v === view && "border-ink! bg-ink! text-white dark:border-fg! dark:bg-fg! dark:text-ink")}>{t(`projects.views.${v}`)}</Link>
            ))}
          </nav>
        }
      />
      <Problems problems={problems} close={close} className="top-[calc(var(--standstill,0px)+0.75rem)] mb-5" />
      {!all ? (
        failed ? <LoadFailed onRetry={refresh} /> : <Loading />
      ) : view === "done" ? (
        <Done projects={done} />
      ) : empty && (!leads || view === "time") ? (
        <div className="grid min-h-60 place-content-center justify-items-center gap-5">
          <Ring value={0.06} size={96} />
          {leads && <Button icon={<Plus className="size-4.5" aria-hidden />} onClick={() => setForm("now")}>{t("projects.new.button")}</Button>}
        </div>
      ) : view === "time" ? (
        <>
          <Timeline
            projects={projects}
            onPlan={(days) => {
              const p = projects.find((one) => one.id === days.project);
              if (!p) return; // somebody else took it away during the drag
              const { name } = p.subtasks.find((s) => s.id === days.subtask) ?? p;
              run(plan(days), name, t("projects.notMoved", { name }));
            }}
            onOpen={(p, s) => (s ? open(p, s) : opened.open(p.id))}
          />
          <p className="mt-4 text-small text-muted"><span className="pointer-coarse:hidden">{t("projects.timeline.mouse")}</span><span className="hidden pointer-coarse:inline">{t("projects.timeline.finger")}</span> {t("projects.timeline.legend")}</p>
        </>
      ) : (
        <>
          <Mine projects={projects} onTick={tick} onOpen={open} />
          <Board
            projects={projects}
            fresh={fresh}
            onMove={
              leads
                ? (to) => {
                    const { name } = projects.find((p) => p.id === to.id)!;
                    run(move(to), name, t("projects.notMoved", { name }));
                  }
                : undefined
            }
            onNew={leads ? setForm : undefined}
            onTick={tick}
            onOpen={open}
          />
        </>
      )}
      {typeof form === "string" && <NewProject column={form} onClose={() => setForm(null)} onMade={setFresh} />}
      {inForm && <EditSubtask {...inForm} onClose={() => setForm(null)} onLost={(error) => add({ name: inForm.subtask.name, text: t("projects.notSaved", { name: inForm.subtask.name }), error })} />}
      <OpenedProject projects={projects} done={done} />
    </div>
  );
}

// A path each, and not behind a "?": a page that stays open for weeks only gets a new version of Rond when the path changes.
export const BoardPage = () => <ProjectsPage view="board" />;
export const TimelinePage = () => <ProjectsPage view="time" />;
export const DonePage = () => <ProjectsPage view="done" />;

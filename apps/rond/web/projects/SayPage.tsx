import { Card, CardTitle, LoadFailed, Loading, PageHeader, cx } from "@rond/ui";
import { useTranslation } from "react-i18next";
import type { ProjectRow } from "../../shared/projects/contract";
import { Meta, OpenLink, Problems, ProjectRing, Vote, useNewDay } from "./parts";
import { OpenedProject } from "./Project";
import { TalkButton } from "./ProjectCard";
import { useProjects, useRun, type Step } from "./store";

/** So many that were finished stay in sight here. Staff have all of them at Projects. */
const LAST = 5;

function One({ project: p, run }: { project: ProjectRow; run: (step: Step) => void }) {
  const { t } = useTranslation();
  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-4 gap-y-2.5 border-t border-line py-4 @max-[26rem]:grid-cols-[auto_minmax(0,1fr)]">
      <div className="@max-[26rem]:row-span-2">{p.doneAt ? <ProjectRing project={p} size={40} /> : <Vote project={p} run={run} />}</div>
      <div className="[overflow-wrap:anywhere] hyphens-auto">
        <h3 className="font-sans text-base leading-snug font-semibold"><OpenLink project={p.id} className="rounded-sm hover:underline">{p.name}</OpenLink></h3>
        <p className="mt-0.5 text-small text-muted">{!p.doneAt && `${t(`projects.column.${p.column}`)} · `}<Meta project={p} /></p>
      </div>
      <TalkButton project={p} className="@max-[26rem]:col-start-2 @max-[26rem]:justify-self-start" />
    </li>
  );
}

/** For everybody: what is going on, with a vote and a say. The plans and the ideas of phase 6 come above and next to it. */
export function SayPage() {
  const { t } = useTranslation();
  const { projects: all, done, failed, refresh } = useProjects({ done: true });
  const { run, problems, close } = useRun();
  useNewDay();
  const projects = all?.filter((p) => !p.hidden) ?? [];
  const ready = done.filter((p) => !p.hidden).slice(0, LAST);
  const row = (p: ProjectRow) => <One key={p.id} project={p} run={(step) => run(step, p.name, t("projects.notSaved", { name: p.name }))} />;
  return (
    <>
      <PageHeader title={t("say.title")} description={t("say.intro")} />
      <Problems problems={problems} close={close} className="top-[calc(var(--standstill,0px)+0.75rem)] mb-5" />
      {!all ? (
        failed ? <LoadFailed onRetry={refresh} /> : <Loading />
      ) : (
        <div className={cx("grid items-start gap-6", ready.length ? "xl:grid-cols-2" : "max-w-3xl")}>
          <Card className="@container p-5 pb-1 md:px-[22px]">
            <CardTitle title={t("say.working")} description={projects.length ? t("say.workingText") : undefined} />
            {projects.length ? <ul className="mt-3">{projects.map(row)}</ul> : <p className="pt-2 pb-5 text-muted">{t("say.none")}</p>}
          </Card>
          {ready.length > 0 && (
            <Card className="@container p-5 pb-1 md:px-[22px]">
              <CardTitle title={t("say.ready")} description={t("say.readyText")} />
              <ul className="mt-3">{ready.map(row)}</ul>
            </Card>
          )}
        </div>
      )}
      <OpenedProject projects={all ?? []} done={done} />
    </>
  );
}

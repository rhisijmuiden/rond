import { Alert, Button, Card, CardTitle, Chip, LoadFailed, Loading, PageHeader, Pill, Ring, buttonClass, cx, hasRole, useSession } from "@rond/ui";
import { ChevronRight, PencilRuler, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useSearchParams } from "react-router-dom";
import type { ProjectRow } from "../../shared/projects/contract";
import { formatDay, today } from "../../shared/projects/days";
import { PROPOSALS as KINDS, type ProposalRow } from "../../shared/software/contract";
import { Meta, OpenLink, Problems, ProjectRing, SMALL, TalkButton, Vote, useNewDay, useOpened } from "../projects/parts";
import { OpenedProject } from "../projects/Project";
import { useLists, useOne, useProjects, useRun } from "../projects/store";
import { smallUrl } from "../screenshots/Gallery";
import { Approve } from "./Decide";
import { PROPOSALS, inOrderOf, stay } from "./ideas";
import { SoftwareChip, Votes, useBy, useSoftware } from "./parts";
import { OpenedProposal } from "./Proposal";
import { NewProposal } from "./ProposalForm";

type Run = ReturnType<typeof useRun>["run"];

/** So many that were finished stay in sight here. Staff have all of them at Projects. */
const LAST = 5;

/** The first few, and a button for the rest. */
function Few<T extends { id: number }>({ all, few, className, children }: { all: T[]; few: number; className?: string; children: (one: T) => ReactNode }) {
  const { t } = useTranslation();
  const [more, setMore] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  const show = () => {
    setMore(true);
    // On with the first one that came in, and not with a button that is gone.
    requestAnimationFrame(() => list.current?.children[few]?.querySelector<HTMLElement>("a, button")?.focus({ preventScroll: true }));
  };
  return (
    <>
      <ul ref={list} className={className}>{(more ? all : all.slice(0, few)).map(children)}</ul>
      {!more && all.length > few && <div className="border-t border-line py-3"><Button variant="ghost" className="-ml-4.5" onClick={show}>{t("projects.mineAll", { count: all.length })}</Button></div>}
    </>
  );
}

function OneProject({ project: p, run }: { project: ProjectRow; run: Run }) {
  const { t } = useTranslation();
  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-4 gap-y-2.5 border-t border-line py-4 @max-[26rem]:grid-cols-[auto_minmax(0,1fr)]">
      <div className="@max-[26rem]:row-span-2">{p.doneAt ? <ProjectRing project={p} size={40} /> : <Vote project={p} run={(step) => run(step, p.name, t("projects.notSaved", { name: p.name }))} />}</div>
      <div className="[overflow-wrap:anywhere] hyphens-auto">
        <h3 className="font-sans text-base leading-snug font-semibold"><OpenLink project={p.id} className="rounded-sm hover:underline">{p.name}</OpenLink></h3>
        <p className="mt-0.5 text-small text-muted">{!p.doneAt && `${t(`projects.column.${p.column}`)} · `}<Meta project={p} /></p>
      </div>
      <TalkButton project={p.id} of={p} name={p.name} className="@max-[26rem]:col-start-2 @max-[26rem]:justify-self-start" />
    </li>
  );
}

/** A plan with its sketch. A press anywhere on the card opens it, except on the vote. */
function Plan({ plan: p, sketches, run }: { plan: ProposalRow; /** One of them has a sketch: then the others get a place for it too, so all titles are in line. */ sketches: boolean; run: Run }) {
  const { t } = useTranslation();
  const by = useBy();
  return (
    <li className="relative flex flex-col overflow-hidden rounded-lg border border-line bg-surface shadow-card [overflow-wrap:anywhere] transition-colors hover:border-brand-light">
      {(p.picture || sketches) && (
        <div className={cx("sketch-paper grid h-42 place-items-center border-b border-line p-3", !p.picture && "max-md:hidden")}>
          {p.picture ? <img src={smallUrl(p.picture)} alt="" width={p.picture.width} height={p.picture.height} loading="lazy" draggable={false} className="size-auto max-h-full max-w-full rounded-sm" style={{ maxHeight: "9rem" }} /> : <PencilRuler className="size-10 text-control" strokeWidth={1.5} aria-hidden />}
        </div>
      )}
      <div className="flex flex-1 flex-col p-5 md:px-[22px]">
        {p.software && <div className="mb-3 flex"><SoftwareChip software={p.software} /></div>}
        <h3 className="font-sans text-base leading-snug font-semibold hyphens-auto">{p.title}</h3>
        <p className="mt-0.5 line-clamp-3 text-muted">{p.why}</p>
        <p className="mt-1.5 text-small text-muted">{by(p)}{p.comments > 0 && ` · ${t("projects.comments", { count: p.comments })}`}</p>
        <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-4">
          <Votes proposal={p} run={(step) => run(step, p.title, t("projects.notSaved", { name: p.title }))} className="relative z-1" />
          <OpenLink idea={p.id} className={cx(SMALL, "gap-2 after:absolute after:inset-0")}>
            {p.news && <span aria-hidden className="size-2 rounded-full bg-brand" />}
            <span>{t("ideas.read")}{p.news && <span className="sr-only">, {t("status.news")}</span>}<span className="sr-only">: {p.title}</span></span>
          </OpenLink>
        </div>
      </div>
    </li>
  );
}

function Idea({ idea: p, fresh, run, onApprove }: { idea: ProposalRow; /** Just sent in from here: it lights up. */ fresh: boolean; run: Run; onApprove: () => void }) {
  const { t } = useTranslation();
  const { user } = useSession();
  const by = useBy();
  /** For a lead who still has to look at it: then the idea is what is new, and not what was said about it. */
  const isNew = p.news && p.can.decide && p.author?.id !== user!.id;
  return (
    <li className={cx("grid gap-x-4 gap-y-2.5 border-t border-line py-4 [overflow-wrap:anywhere] @min-[30rem]:grid-cols-[minmax(0,1fr)_auto]", fresh && "arrived")}>
      <div className="min-w-0">
        <h3 className="font-sans text-base leading-snug font-semibold hyphens-auto"><OpenLink idea={p.id} className="rounded-sm hover:underline">{p.title}</OpenLink></h3>
        <p className="mt-0.5 flex flex-wrap gap-x-2.5 text-small text-muted">
          {isNew && <span className="inline-flex items-center gap-1.5 font-semibold text-link"><span className="size-2 rounded-full bg-brand" aria-hidden />{t("ideas.new")}</span>}
          <span>{by(p)}</span>
        </p>
        {p.software && <div className="mt-1.5 flex"><SoftwareChip software={p.software} /></div>}
      </div>
      <Chip tone="warn" className="justify-self-start whitespace-normal! @min-[30rem]:justify-self-end @min-[30rem]:self-start">{t("ideas.waits")}</Chip>
      <div className="col-span-full flex flex-wrap gap-1.5">
        <Votes proposal={p} run={(step) => run(step, p.title, t("projects.notSaved", { name: p.title }))} />
        <TalkButton idea={p.id} of={isNew ? { ...p, news: false } : p} name={p.title} />
        {p.can.decide && <button type="button" onClick={onApprove} className={cx(SMALL, "@min-[28rem]:ml-auto")}><span>{t("ideas.approve.button")}<span className="sr-only">: {p.title}</span></span></button>}
      </div>
    </li>
  );
}

function DecidedOne({ proposal: p }: { proposal: ProposalRow }) {
  const { t, i18n } = useTranslation();
  const by = useBy();
  const yes = p.state === "approved";
  return (
    <li className="border-t border-line py-4 [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1.5">
        <h3 className="min-w-0 flex-1 basis-40 font-sans text-base leading-snug font-semibold hyphens-auto"><OpenLink idea={p.id} className="rounded-sm hover:underline">{p.title}</OpenLink></h3>
        <Chip tone={yes ? "ok" : "neutral"}>{t(yes ? "ideas.decided.yes" : "ideas.decided.no")}</Chip>
      </div>
      <p className="mt-0.5 text-small text-muted">
        {by(p)} · {formatDay(today(new Date(p.decidedAt!)), i18n.language)}
        {p.news && <span className="font-semibold text-link"> · {t("status.news")}</span>}
      </p>
      {p.answer && <p className="mt-1.5 line-clamp-2">{p.answer}</p>}
      {p.project && <p className="mt-1.5">{t("ideas.decided.became")} <OpenLink project={p.project.id} className="font-semibold text-link underline underline-offset-3">{p.project.name}</OpenLink></p>}
    </li>
  );
}

/** "Decided" is at the bottom of the page: this says at the top that there is an answer for you. */
function Answered({ proposals }: { proposals: ProposalRow[] }) {
  const { t } = useTranslation();
  if (!proposals.length) return null;
  return (
    <ul className="mb-6 grid gap-2">
      {proposals.slice(0, 3).map((p) => (
        <li key={p.id}>
          <OpenLink idea={p.id} className="flex items-center gap-3 rounded-lg border border-brand bg-brand-soft px-4 py-3 [overflow-wrap:anywhere]">
            <Ring value={p.state === "approved" ? 1 : 0} size={32} />
            <span className="min-w-0 flex-1 font-semibold">{t(`ideas.decided.news.${p.kind}`, { title: p.title })}</span>
            <ChevronRight className="size-5 shrink-0 text-link" aria-hidden />
          </OpenLink>
        </li>
      ))}
    </ul>
  );
}

/** For everybody: what may come first, what is going on, and what colleagues came up with. With a vote and a say in all of it. */
export function SayPage() {
  const { t } = useTranslation();
  const { user } = useSession();
  const staff = hasRole(user, "staff");
  const board = useProjects({ done: true });
  const book = useLists(PROPOSALS, { over: true });
  const { run, problems, close } = useRun();
  const [params, setParams] = useSearchParams();
  const { state } = useLocation();
  const opened = useOpened("idea");
  const making = useOpened("new");
  useNewDay();
  /** Approving from the list. With an idea open it belongs to that one. */
  const approving = useOpened("approve");
  const { row: toApprove, missing } = useOne(PROPOSALS, opened.id === null ? approving.id : null, book.all);
  const nothing = opened.id === null && approving.id !== null && (approving.id === 0 || missing || (!!toApprove && !toApprove.can.decide));
  useEffect(() => void (nothing && approving.drop()), [nothing]);
  const [approved, setApproved] = useState<number | null>(null);
  const [fresh, setFresh] = useState<number | null>(null);

  const about = Number(params.get("software")) || null;
  const list = useSoftware(about !== null).data?.software;
  const one = list?.find((s) => s.id === about);
  const name = one?.name ?? book.all.find((p) => p.software?.id === about)?.software!.name ?? t("software.this");
  const kind = KINDS.find((one) => one === params.get("new") && (one === "idea" || staff));

  const order = useRef<number[] | null>(null);
  if (book.ready) order.current = stay(order.current, book.all.filter((p) => p.state === "open"), user!.id);
  const shown = about === null ? book.all : book.all.filter((p) => p.software?.id === about);
  const open = inOrderOf(order.current ?? [], shown.filter((p) => p.state === "open"));
  const plans = open.filter((p) => p.kind === "plan");
  const ideas = open.filter((p) => p.kind === "idea");
  const decided = shown.filter((p) => p.state !== "open");
  const projects = board.projects?.filter((p) => !p.hidden) ?? [];
  const ready = board.done.filter((p) => !p.hidden).slice(0, LAST);
  const done = approved === null ? undefined : book.all.find((p) => p.id === approved);

  const CARD = "@container p-5 pb-1 md:px-[22px]";
  return (
    <>
      <PageHeader
        title={t("say.title")}
        description={t("say.intro")}
        actions={
          <div className="flex flex-wrap gap-2.5">
            {staff && <OpenLink make="plan" className={buttonClass("secondary")}>{t("ideas.make.plan")}</OpenLink>}
            <OpenLink make="idea" className={buttonClass()}>{t("ideas.make.idea")}</OpenLink>
          </div>
        }
      />
      <Problems problems={problems} close={close} className="top-[calc(var(--standstill,0px)+0.75rem)] mb-5" />
      <Answered proposals={book.all.filter((p) => p.state !== "open" && p.news && p.author?.id === user!.id)} />
      {done?.state === "approved" && (
        <Alert tone="ok" onClose={() => setApproved(null)} className="sticky top-[calc(var(--standstill,0px)+0.75rem)] z-20 mb-5 shadow-float">
          <span className="font-semibold">{t("ideas.approve.done", { title: done.title })}</span>{" "}
          {done.project && <OpenLink project={done.project.id} className="font-semibold underline underline-offset-3">{t("projects.look")}</OpenLink>}
        </Alert>
      )}
      {about !== null && (
        <p className="mb-5">
          <Pill on aria-label={t("software.showAll", { name })} onClick={() => setParams((now) => (now.delete("software"), now), { replace: true })} className="inline-flex min-h-11 items-center gap-2">
            <span>{t("software.about", { name })}</span>
            <X className="size-4 shrink-0" aria-hidden />
          </Pill>
        </p>
      )}
      {plans.length > 0 && (
        <section aria-labelledby="plans" className="mb-7">
          <h2 id="plans" className="text-lg leading-snug tracking-tight">{t("ideas.plans.title")}</h2>
          <p className="mt-0.5 mb-4 text-small text-muted">{t("ideas.plans.text")}</p>
          <Few all={plans} few={6} className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,18rem),1fr))] gap-5">{(p) => <Plan key={p.id} plan={p} sketches={plans.some((one) => one.picture)} run={run} />}</Few>
        </section>
      )}
      <div className={cx("grid items-start gap-6", about === null ? "xl:grid-cols-2" : "max-w-3xl")}>
        {about === null && (
          <div className="grid min-w-0 gap-6">
            <Card className={CARD}>
              <CardTitle title={t("say.working")} description={projects.length ? t("say.workingText") : undefined} />
              {!board.projects ? (board.failed ? <LoadFailed onRetry={board.refresh} /> : <Loading />) : projects.length ? <ul className="mt-3">{projects.map((p) => <OneProject key={p.id} project={p} run={run} />)}</ul> : <p className="pt-2 pb-5 text-muted">{t("say.none")}</p>}
            </Card>
            {ready.length > 0 && (
              <Card className={CARD}>
                <CardTitle title={t("say.ready")} description={t("say.readyText")} />
                <ul className="mt-3">{ready.map((p) => <OneProject key={p.id} project={p} run={run} />)}</ul>
              </Card>
            )}
          </div>
        )}
        <div className="grid min-w-0 gap-6">
          <Card className={CARD}>
            <CardTitle title={t("ideas.list.title")} description={ideas.length ? t("ideas.list.text") : undefined} />
            {!book.ready ? (
              book.failed ? <LoadFailed onRetry={book.refresh} /> : <Loading />
            ) : ideas.length ? (
              <div className="mt-3"><Few all={ideas} few={10}>{(p) => <Idea key={p.id} idea={p} fresh={p.id === fresh} run={run} onApprove={() => approving.open(p.id)} />}</Few></div>
            ) : (
              <div className="flex items-center gap-4 pt-3 pb-6">
                <Ring value={0.06} size={56} className="max-[24rem]:hidden" />
                <p className="min-w-0">{about === null ? t("ideas.list.none") : t(one && !one.archived ? "ideas.list.noneAbout" : "ideas.list.noneOld", { name })}</p>
              </div>
            )}
          </Card>
          {decided.length > 0 && (
            <Card className={CARD}>
              <CardTitle title={t("ideas.decided.title")} />
              <div className="mt-3"><Few all={decided} few={LAST}>{(p) => <DecidedOne key={p.id} proposal={p} />}</Few></div>
            </Card>
          )}
        </div>
      </div>
      {toApprove?.can.decide && <Approve key={toApprove.id} pictures proposal={toApprove} onClose={approving.close} onDrop={approving.drop} onDone={() => setApproved(toApprove.id)} />}
      {kind && <NewProposal key={kind} kind={kind} software={about} onBegun={() => setParams((now) => (now.delete("software"), now), { replace: true, state })} onClose={making.close} onMade={(id, look) => (setFresh(id), look ? opened.open(id, true) : making.drop())} />}
      <OpenedProposal proposals={book.all} />
      <OpenedProject projects={board.projects ?? []} done={board.done} />
    </>
  );
}

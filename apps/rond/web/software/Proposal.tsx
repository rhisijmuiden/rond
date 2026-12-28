import { Button, ConfirmDialog, Dialog, LoadFailed, Loading, Ring, Textarea, cx, del, post, useSending } from "@rond/ui";
import { Lightbulb, PencilRuler } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { formatDay, today } from "../../shared/projects/days";
import type { Proposal as Full, ProposalRow } from "../../shared/software/contract";
import { OpenLink, Problems, useOpened } from "../projects/parts";
import { change, useOne, useRun, type Step } from "../projects/store";
import { EMPTY as NO_COMMENT, Talk } from "../projects/Talk";
import { Gallery } from "../screenshots/Gallery";
import { pictures } from "../screenshots/pictures";
import { Text } from "../tickets/Thread";
import { Approve, Decline, EMPTY as NOTHING, draftOf } from "./Decide";
import { PROPOSALS, followIdeas, proposalUrl } from "./ideas";
import { SoftwareChip, Tile, Votes, useBy } from "./parts";
import { ChangeProposal, EMPTY as UNCHANGED } from "./ProposalForm";

const DAY = (iso: string, language: string) => formatDay(today(new Date(iso)), language);

/** What came out of it, in the words of who decided. */
function Decided({ proposal: p }: { proposal: ProposalRow }) {
  const { t, i18n } = useTranslation();
  const yes = p.state === "approved";
  return (
    <div className="mb-6 flex items-start gap-4 rounded-lg bg-surface-2 p-4">
      <Ring value={yes ? 1 : 0} size={44} className="max-[24rem]:hidden" />
      <div className="min-w-0 flex-1 space-y-1">
        <p className="font-semibold">{t(yes ? (p.project ? "ideas.decided.project" : "ideas.decided.approved") : "ideas.decided.declined")}</p>
        {p.project && <p><OpenLink project={p.project.id} className="font-semibold text-link underline underline-offset-3">{p.project.name}</OpenLink></p>}
        {p.answer && <Text>{p.answer}</Text>}
        <p className="text-small text-muted">{DAY(p.decidedAt!, i18n.language)}</p>
      </div>
    </div>
  );
}

interface Props {
  proposal: ProposalRow;
  /** undefined: not loaded yet. */
  full?: Full;
  failed: boolean;
  onRetry: () => unknown;
  /** Open at the discussion. */
  talk: boolean;
  onClose: () => void;
}

/** An idea or a plan: what everybody may read, vote on and say, and below that what a lead decides. */
function Proposal({ proposal: p, full, failed, onRetry, talk, onClose }: Props) {
  const { t, i18n } = useTranslation();
  const by = useBy();
  const [open, setOpen] = useState<"change" | "remove" | null>(null);
  // In the address, so Back closes only that one and leaves this one open.
  const [approve, decline] = [useOpened("approve"), useOpened("decline")];
  // A moment later than this one, or it would lie below it when both open at once, such as after a reload.
  const [up, setUp] = useState(false);
  useEffect(() => setUp(true), []);
  const deciding = !up || !p.can.decide ? null : approve.id === p.id ? "approve" : decline.id === p.id ? "decline" : null;
  const { run: start, problems, close: closeProblem } = useRun();
  const run = (step: Step<ProposalRow, Full>) => start(step, p.title, t("projects.notSaved", { name: p.title }));
  const close = () => setOpen(null);
  const plan = p.kind === "plan";
  const waits = p.state === "open";
  // Decided from here, the buttons are gone and the news is at the top: the focus and the page go there.
  const news = useRef<HTMLDivElement>(null);
  const before = useRef({ state: p.state, deciding });
  useEffect(() => {
    if (before.current.deciding && !deciding && before.current.state !== p.state) requestAnimationFrame(() => (news.current?.focus({ preventScroll: true }), news.current?.scrollIntoView({ block: "nearest" })));
    if (!before.current.deciding || !deciding) before.current = { state: p.state, deciding };
  }, [deciding, p.state]);
  return (
    <Dialog
      wide="full"
      title={p.title}
      atTitle={!talk}
      onClose={onClose}
      before={<Tile icon={plan ? PencilRuler : Lightbulb} className="size-11 md:size-14" />}
      under={
        <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-small text-muted">
          <p>{by(p)} · {DAY(p.createdAt, i18n.language)}</p>
          {p.software && <SoftwareChip software={p.software} />}
        </div>
      }
      footer={
        <>
          <Button variant="secondary" onClick={onClose} className="mr-auto">{t("common.close")}</Button>
          {p.can.decide && waits && <Button variant="secondary" onClick={() => decline.open(p.id)}>{t("ideas.decline.button")}</Button>}
          {p.can.decide && waits && <Button onClick={() => approve.open(p.id)}>{t("ideas.approve.button")}</Button>}
          {p.can.decide && p.state === "declined" && <Button variant="secondary" onClick={() => run({ on: PROPOSALS, call: () => post<Full>(`${proposalUrl(p.id)}/reopen`) })}>{t("ideas.reopen")}</Button>}
        </>
      }
    >
      <Problems problems={problems} close={closeProblem} className="top-0 mb-4" />
      <div ref={news} tabIndex={-1} aria-live="polite" className="scroll-mt-4 rounded-lg outline-none!">{!waits && <Decided proposal={p} />}</div>
      <div className="grid gap-x-8 gap-y-7 md:grid-cols-2">
        <div className="@container min-w-0 space-y-5">
          {plan && !!full?.pictures.length && <Gallery big attachments={full.pictures} />}
          <div>
            {plan && <h3 className="mb-1 font-sans font-semibold">{t("ideas.form.why.plan")}</h3>}
            <Text>{p.why}</Text>
          </div>
          {plan && full && (
            <div>
              <h3 className="mb-1 font-sans font-semibold">{t("ideas.form.what")}</h3>
              <Text>{full.what}</Text>
            </div>
          )}
          {!plan && !!full?.pictures.length && <Gallery attachments={full.pictures} />}
          {!full && (failed ? <LoadFailed onRetry={onRetry} /> : <Loading />)}
          <div className={cx(waits && "border-t border-line pt-4")}>
            {waits && <p className="mb-2 font-semibold">{t(plan ? "ideas.vote.askPlan" : "ideas.vote.askIdea")}</p>}
            <Votes proposal={p} run={run} />
            {waits && <p className="mt-2 text-small text-muted">{t("ideas.vote.secret")}</p>}
          </div>
          {full && (p.can.change || p.can.remove) && (
            <div className="flex flex-wrap gap-2 border-t border-line pt-4">
              {p.can.change && <Button variant="secondary" onClick={() => setOpen("change")}>{t("projects.change")}</Button>}
              {p.can.remove && <Button variant="secondary" className="text-bad" onClick={() => setOpen("remove")}>{t("common.delete")}</Button>}
            </div>
          )}
        </div>
        <Talk about={{ on: PROPOSALS, url: proposalUrl(p.id), draft: `comment.proposal.${p.id}`, open: { idea: p.id }, title: p.title, erase: p.can.erase }} comments={full?.comments} failed={failed} onRetry={onRetry} here={talk} />
      </div>
      {deciding === "approve" && <Approve proposal={p} onClose={approve.close} onDrop={approve.drop} />}
      {deciding === "decline" && <Decline proposal={p} onClose={decline.close} onDrop={decline.drop} />}
      {open === "change" && full && <ChangeProposal proposal={{ ...full, can: p.can }} onClose={close} />}
      {open === "remove" && (
        <ConfirmDialog title={t("projects.form.deleteTitle", { name: p.title })} action={t("common.delete")} onClose={close} onConfirm={async () => (await change({ on: PROPOSALS, call: async () => (await del(proposalUrl(p.id)), { gone: p.id }) }), followIdeas(), onClose())}>
          {t("ideas.deleteText")} {p.project && t("ideas.deleteProject")}
        </ConfirmDialog>
      )}
    </Dialog>
  );
}

/** What somebody typed about something that was deleted meanwhile: to copy, because it cannot go anywhere any more. */
function Unsent({ id }: { id: number }) {
  const { t } = useTranslation();
  const field = useId();
  const comment = useSending(`comment.proposal.${id}`, NO_COMMENT, pictures).draft;
  const changed = useSending(`proposal.${id}`, UNCHANGED, pictures).draft;
  const approve = useSending(draftOf("approve", id), NOTHING, pictures).draft;
  const decline = useSending(draftOf("decline", id), NOTHING, pictures).draft;
  const words = [comment.body, ...(changed.began ? [changed.title, changed.why, changed.what] : []), approve.name, approve.about, approve.answer, decline.answer].filter((one) => one?.trim()).join("\n\n");
  if (!words) return null;
  return (
    <div className="mt-5">
      <label htmlFor={field} className="mb-1.5 block font-semibold">{t("ideas.unsent")}</label>
      <Textarea id={field} readOnly value={words} onFocus={(e) => e.target.select()} />
    </div>
  );
}

/** The idea or the plan that is in the address. */
export function OpenedProposal({ proposals }: { proposals: ProposalRow[] }) {
  const { t } = useTranslation();
  const { id, talk, close } = useOpened("idea");
  const { row, full, missing, failed, refresh } = useOne(PROPOSALS, id, proposals);
  if (id === null) return null;
  if (row) return <Proposal key={id} proposal={row} full={full} failed={failed} onRetry={refresh} talk={talk} onClose={close} />;
  const gone = missing || id === 0;
  if (!gone && !failed) return null; // on its way
  return (
    <Dialog title={t(gone ? "ideas.missing" : "say.title")} onClose={close} footer={<Button variant="secondary" onClick={close} data-autofocus>{t("common.close")}</Button>}>
      {gone ? <>{t("ideas.missingText")}{id > 0 && <Unsent id={id} />}</> : <LoadFailed onRetry={refresh} />}
    </Dialog>
  );
}

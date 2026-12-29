import { ApiError, Alert, Button, Dialog, Field, Input, LoadFailed, Loading, Pill, Reason, Textarea, get, intoSight, post, setLive, useLive, useSending, useSession } from "@rond/ui";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { COLUMNS, type Column } from "../../shared/projects/places";
import { MAX, type Proposal, type ProposalRow } from "../../shared/software/contract";
import type { Attachment } from "../contract";
import { ABOUT, NAME } from "../projects/form";
import { change } from "../projects/store";
import { Gallery } from "../screenshots/Gallery";
import { pictures } from "../screenshots/pictures";
import { Text } from "../tickets/Thread";
import { PROPOSALS, followIdeas, hasBegun, isAnother, isRefusal, proposalUrl, shorten, standing, type Way } from "./ideas";
import { SoftwareChip } from "./parts";

/** What a lead typed is kept until it was sent or cancelled, as an answer in a ticket. There are no pictures in it. */
export const EMPTY = { attachments: [] as Attachment[], /** null: not touched, so it is what the idea says. */ name: null as string | null, about: null as string | null, column: "later" as Column, answer: "", /** It was pressed, and the server did not refuse it. */ tried: false, /** Which text the lead was looking at when they began. null: they did not begin yet. */ version: null as string | null };
export const draftOf = (way: Way, id: number) => `decide.${way}.${id}`;

interface Props {
  proposal: ProposalRow;
  /** From the list, where nobody saw the pictures yet: then they stand here. */
  pictures?: boolean;
  onClose: () => void;
  /** Away with it without going back: there is nothing to decide. */
  onDrop: () => void;
  onDone?: () => void;
}

/** Who hears it. null: nobody else, because it is your own or the account is gone. */
function useOther({ author }: ProposalRow) {
  const { user } = useSession();
  return author?.id === user!.id ? null : author;
}

/**
 * What they decide about, as it was when the form opened. When whoever sent it in changed it meanwhile nothing is
 * decided: then the new text is here (`now`), and the next press is about that. That also goes for what was typed
 * earlier and kept: the words of the lead hide that the idea is another one by now.
 */
function useDecision(way: Way, { proposal: p, onClose, onDrop, onDone }: Props) {
  const url = proposalUrl(p.id);
  const { data, error: notLoaded, refresh } = useLive<Proposal>(url);
  const [seen, setSeen] = useState(data);
  useEffect(() => void (data && setSeen((now) => now ?? data)), [data]);
  const form = useSending<typeof EMPTY, Proposal>(draftOf(way, p.id), EMPTY, pictures);
  const { draft, phase, error, sent } = form;
  useEffect(() => {
    if (seen && !draft.version && hasBegun(draft)) form.change({ version: seen.version });
  }, [seen, draft]);
  const stands = phase || sent ? "open" : standing(p.state, way, { tried: draft.tried, error });

  const forget = () => {
    form.callOff();
    form.change(EMPTY);
  };
  /** It closes only once: going back twice would leave the page. */
  const closing = useRef(false);
  const finished = !!sent || stands === "worked";
  useEffect(() => {
    if (!finished || closing.current) return;
    closing.current = true;
    if (sent) form.seen();
    else forget();
    followIdeas();
    onDone?.();
    onClose();
  }, [finished]);
  // Such as with Forward, after it was decided here: then there is nothing to read.
  useEffect(() => {
    if (stands !== "late" || hasBegun(draft)) return;
    closing.current = true;
    onDrop();
  }, []);
  // For who is signed out it stays: the line that tells them is kept along with it.
  useEffect(() => {
    if (isRefusal(error) && (error as ApiError).status !== 401) form.change({ tried: false });
  }, [error]);

  const decide = (values: object) => {
    if (phase || !seen || stands !== "open") return;
    form.change({ tried: true, version: draft.version ?? seen.version });
    const call = async () => {
      try {
        return await post<Proposal>(`${url}/${way}`, { ...values, version: seen.version });
      } catch (error) {
        if (error instanceof ApiError && error.code === "proposal_changed") {
          const now = await get<Proposal>(url);
          setLive(url, now);
          setSeen(now);
        }
        throw error;
      }
    };
    void form.send({
      post: () => change({ on: PROPOSALS, call }),
      onSent: followIdeas,
      outcome: () => ({ text: `ideas.${way}.done`, to: `/say?idea=${p.id}`, link: "projects.look" }),
      title: p.title,
      page: `/say?idea=${p.id}&${way}=${p.id}`,
      failed: { text: "sending.notDone", link: "ideas.sent.back" },
    });
  };
  const waiting: ReactNode = !seen && (notLoaded ? <LoadFailed onRetry={refresh} /> : <Loading />);
  return { form, seen, waiting, decide, forget, late: stands === "late" && !closing.current, now: seen && (error || hasBegun(draft)) && isAnother(draft, seen) ? <Now proposal={seen} /> : null };
}

/** How it reads since it was changed. The line below it says that it was. */
function Now({ proposal: p }: { proposal: Proposal }) {
  const { t } = useTranslation();
  return (
    <section aria-label={t("ideas.now")} className="space-y-3 rounded-lg bg-surface-2 p-4 [overflow-wrap:anywhere]">
      <p className="text-small text-muted">{t("ideas.now")}</p>
      <p className="font-semibold">{p.title}</p>
      <Text>{p.why}</Text>
      {p.what && <Text>{p.what}</Text>}
      {p.software && <SoftwareChip software={p.software} className="bg-surface" />}
      {p.pictures.length > 0 && <Gallery attachments={p.pictures} />}
    </section>
  );
}

/** The dialog around the fields. Only Cancel throws away what was typed. */
function Frame({ way, state, decision, onSubmit, onClose, children }: { way: Way; state: ProposalRow["state"]; decision: ReturnType<typeof useDecision>; onSubmit: () => void; onClose: () => void; children: ReactNode }) {
  const { t } = useTranslation();
  const { form, late, now, waiting, forget } = decision;
  const busy = !!form.phase;
  return (
    <Dialog
      title={t(`ideas.${way}.title`)}
      busy={busy}
      onClose={onClose}
      onSubmit={onSubmit}
      footer={
        <>
          <Button variant="secondary" disabled={busy} onClick={() => (late || forget(), onClose())}>{t(late ? "common.close" : "common.cancel")}</Button>
          {!late && <Button type="submit" loading={busy}>{t(`ideas.${way}.button`)}</Button>}
        </>
      }
    >
      <div className="space-y-5">
        {children}
        {now}
        {waiting}
        {late ? <Alert ref={intoSight} tone="warn">{t(`ideas.tooLate.${state}`)}</Alert> : form.error ? <Reason form={form} /> : now && !busy && <Alert ref={intoSight} tone="warn">{t("ideas.meanwhile")}</Alert>}
      </div>
    </Dialog>
  );
}

/** It becomes a project that everybody sees, with the words that stand here. */
export function Approve(props: Props) {
  const { proposal: p, pictures, onClose } = props;
  const { t } = useTranslation();
  const other = useOther(p);
  const decision = useDecision("approve", props);
  const { form, seen, now } = decision;
  const { draft, change: set, phase } = form;
  const [missing, setMissing] = useState(false);
  const { title, why } = seen ?? p;
  const name = draft.name ?? title;
  const about = draft.about ?? shorten(why, ABOUT);
  const submit = () => {
    setMissing(!name.trim());
    if (name.trim()) decision.decide({ name: name.trim(), about: about.trim(), column: draft.column, answer: draft.answer.trim() });
  };
  return (
    <Frame way="approve" state={p.state} decision={decision} onSubmit={submit} onClose={onClose}>
      <p>{t("ideas.approve.text")}</p>
      <Field label={t("projects.form.name")} error={missing && t("projects.needName")}>{(f) => <Input {...f} readOnly={!!phase} value={name} maxLength={NAME} onChange={(e) => (set({ name: e.target.value }), setMissing(false))} />}</Field>
      <Field label={t("projects.form.about")} hint={t(why.length > ABOUT ? "ideas.approve.cut" : "projects.form.aboutHint")} optional>{(f) => <Textarea {...f} readOnly={!!phase} value={about} maxLength={ABOUT} onChange={(e) => set({ about: e.target.value })} />}</Field>
      {pictures && !now && !!seen?.pictures.length && <Gallery attachments={seen.pictures} />}
      <div role="group" aria-label={t("ideas.approve.column")}>
        <p className="mb-1.5 font-semibold">{t("ideas.approve.column")}</p>
        <div className="flex flex-wrap gap-1.5">{COLUMNS.map((c) => <Pill key={c} on={c === draft.column} onClick={() => set({ column: c })} className="min-h-11">{t(`projects.column.${c}`)}</Pill>)}</div>
        <p aria-live="polite" className="mt-1.5 text-small text-muted first-letter:uppercase">{t(`projects.hint.${draft.column}`)}</p>
      </div>
      <Field label={other ? t("ideas.approve.word", { name: other.name }) : t("ideas.approve.wordAll")} hint={t("ideas.approve.wordHint")} optional>
        {(f) => <Textarea {...f} readOnly={!!phase} value={draft.answer} maxLength={MAX.answer} onChange={(e) => set({ answer: e.target.value })} />}
      </Field>
    </Frame>
  );
}

/** Never without a word to who sent it in. */
export function Decline(props: Props) {
  const { proposal: p, onClose } = props;
  const { t } = useTranslation();
  const other = useOther(p);
  const decision = useDecision("decline", props);
  const { draft, change: set, phase } = decision.form;
  const [missing, setMissing] = useState(false);
  const words = draft.answer.trim();
  const submit = () => {
    setMissing(!words);
    if (words) decision.decide({ answer: words });
  };
  return (
    <Frame way="decline" state={p.state} decision={decision} onSubmit={submit} onClose={onClose}>
      <p className="font-semibold">{(decision.seen ?? p).title}</p>
      <Field label={other ? t("ideas.decline.word", { name: other.name }) : t("ideas.decline.why")} hint={t("ideas.decline.hint")} error={missing && t("ideas.decline.empty")}>
        {(f) => <Textarea {...f} readOnly={!!phase} value={draft.answer} maxLength={MAX.answer} onChange={(e) => (set({ answer: e.target.value }), setMissing(false))} />}
      </Field>
    </Frame>
  );
}

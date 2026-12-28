import { ApiError, Field, Input, LoadFailed, Loading, Pill, Textarea, get, post, setLive, useLive, useSession } from "@rond/ui";
import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { COLUMNS, type Column } from "../../shared/projects/places";
import { MAX, type Proposal, type ProposalRow } from "../../shared/software/contract";
import { ABOUT, Form, NAME } from "../projects/form";
import { Gallery } from "../screenshots/Gallery";
import { Text } from "../tickets/Thread";
import { PROPOSALS, followIdeas, proposalUrl, shorten } from "./ideas";
import { SoftwareChip } from "./parts";

interface Props {
  proposal: ProposalRow;
  /** From the list, where nobody saw the pictures yet: then they stand here. */
  pictures?: boolean;
  onClose: () => void;
  onDone?: () => void;
}

/** Somebody else can decide while the form is open. */
function useTooLate({ state }: ProposalRow) {
  const { t } = useTranslation();
  return state === "open" ? undefined : t(`ideas.tooLate.${state}`);
}

/** Who hears it. null: nobody else, because it is your own or the account is gone. */
function useOther({ author }: ProposalRow) {
  const { user } = useSession();
  return author?.id === user!.id ? null : author;
}

/**
 * What they decide about, as it was when the form opened. When whoever sent it in changed it meanwhile nothing is
 * decided: then the new text is here (`changed`), and the next press is about that.
 */
function useSeen(id: number) {
  const url = proposalUrl(id);
  const { data, error, refresh } = useLive<Proposal>(url);
  const [seen, setSeen] = useState(data);
  const [changed, setChanged] = useState(false);
  useEffect(() => void (data && setSeen((now) => now ?? data)), [data]);
  const decide = (way: "approve" | "decline", values: object) =>
    seen &&
    (async () => {
      try {
        return await post<Proposal>(`${url}/${way}`, { ...values, version: seen.version });
      } catch (error) {
        if (error instanceof ApiError && error.code === "proposal_changed") {
          const now = await get<Proposal>(url);
          setLive(url, now);
          setSeen(now);
          setChanged(true);
        }
        throw error;
      }
    });
  const waiting: ReactNode = !seen && (error ? <LoadFailed onRetry={refresh} /> : <Loading />);
  return { seen, waiting, decide, now: changed && seen ? <Now proposal={seen} /> : null };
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

/** It becomes a project that everybody sees, with the words that stand here. */
export function Approve({ proposal: p, pictures, onClose, onDone }: Props) {
  const { t } = useTranslation();
  const other = useOther(p);
  const { seen, waiting, decide, now } = useSeen(p.id);
  /** null: not touched, so it is what the idea says. */
  const [typedName, setName] = useState<string | null>(null);
  const [typedAbout, setAbout] = useState<string | null>(null);
  const [answer, setAnswer] = useState("");
  const [column, setColumn] = useState<Column>("later");
  const [missing, setMissing] = useState(false);
  const { title, why } = seen ?? p;
  const name = typedName ?? title;
  const about = typedAbout ?? shorten(why, ABOUT);
  const work = () => {
    setMissing(!name.trim());
    return (name.trim() && decide("approve", { name: name.trim(), about: about.trim(), column, answer: answer.trim() })) || null;
  };
  return (
    <Form on={PROPOSALS} title={t("ideas.approve.title")} action={t("ideas.approve.button")} tooLate={useTooLate(p)} onClose={onClose} work={work} onDone={() => (followIdeas(), onDone?.())}>
      <p>{t("ideas.approve.text")}</p>
      <Field label={t("projects.form.name")} error={missing && t("projects.needName")}>{(f) => <Input {...f} value={name} maxLength={NAME} onChange={(e) => (setName(e.target.value), setMissing(false))} />}</Field>
      <Field label={t("projects.form.about")} hint={t(why.length > ABOUT ? "ideas.approve.cut" : "projects.form.aboutHint")} optional>{(f) => <Textarea {...f} value={about} maxLength={ABOUT} onChange={(e) => setAbout(e.target.value)} />}</Field>
      {pictures && !now && !!seen?.pictures.length && <Gallery attachments={seen.pictures} />}
      <div role="group" aria-label={t("ideas.approve.column")}>
        <p className="mb-1.5 font-semibold">{t("ideas.approve.column")}</p>
        <div className="flex flex-wrap gap-1.5">{COLUMNS.map((c) => <Pill key={c} on={c === column} onClick={() => setColumn(c)} className="min-h-11">{t(`projects.column.${c}`)}</Pill>)}</div>
        <p aria-live="polite" className="mt-1.5 text-small text-muted first-letter:uppercase">{t(`projects.hint.${column}`)}</p>
      </div>
      <Field label={other ? t("ideas.approve.word", { name: other.name }) : t("ideas.approve.wordAll")} hint={t("ideas.approve.wordHint")} optional>
        {(f) => <Textarea {...f} value={answer} maxLength={MAX.answer} onChange={(e) => setAnswer(e.target.value)} />}
      </Field>
      {now}
      {waiting}
    </Form>
  );
}

/** Never without a word to who sent it in. */
export function Decline({ proposal: p, onClose, onDone }: Props) {
  const { t } = useTranslation();
  const other = useOther(p);
  const { seen, waiting, decide, now } = useSeen(p.id);
  const [answer, setAnswer] = useState("");
  const [missing, setMissing] = useState(false);
  const words = answer.trim();
  const work = () => {
    setMissing(!words);
    return (words && decide("decline", { answer: words })) || null;
  };
  return (
    <Form on={PROPOSALS} title={t("ideas.decline.title")} action={t("ideas.decline.button")} tooLate={useTooLate(p)} onClose={onClose} work={work} onDone={() => (followIdeas(), onDone?.())}>
      <p className="font-semibold">{(seen ?? p).title}</p>
      <Field label={other ? t("ideas.decline.word", { name: other.name }) : t("ideas.decline.why")} hint={t("ideas.decline.hint")} error={missing && t("ideas.decline.empty")}>
        {(f) => <Textarea {...f} value={answer} maxLength={MAX.answer} onChange={(e) => (setAnswer(e.target.value), setMissing(false))} />}
      </Field>
      {now}
      {waiting}
    </Form>
  );
}

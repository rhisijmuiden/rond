import { Alert, Button, Dialog, Field, Input, Reason, Ring, Textarea, intoSight, patch, post, useSending, type Sending } from "@rond/ui";
import { UsersRound } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { MAX, type Picture, type Proposal, type ProposalKind, type SoftwareName } from "../../shared/software/contract";
import { change } from "../projects/store";
import { Screenshots } from "../screenshots/Screenshots";
import { pictures } from "../screenshots/pictures";
import { PROPOSALS, followIdeas, proposalUrl } from "./ideas";
import { SoftwareField, useChoices } from "./parts";

interface Draft {
  title: string;
  why: string;
  what: string;
  softwareId: number | null;
  attachments: Picture[];
  /** Only while something that is there already is being changed: how it was when that began. */
  before: string | null;
}
type Values = Pick<Draft, "title" | "why" | "what" | "softwareId">;
const EMPTY: Draft = { title: "", why: "", what: "", softwareId: null, attachments: [], before: null };

interface FieldsProps {
  kind: ProposalKind;
  form: Sending<Draft, Proposal>;
  heading: string;
  action: string;
  /** What it is about already, for in the list. */
  software?: SoftwareName | null;
  /** It cannot be changed any more, and why. */
  tooLate?: ReactNode;
  onClose: () => void;
  /** With what is filled in, once all of it is right. */
  onSend: (values: Values) => void;
}

/** The fields of an idea, and of a plan: that has one more. */
function Fields({ kind, form, heading, action, software, tooLate, onClose, onSend }: FieldsProps) {
  const { t } = useTranslation();
  const { draft, change: set, phase } = form;
  const { list, choices } = useChoices(software);
  const [tried, setTried] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const [title, why, what] = [draft.title.replace(/\s+/g, " ").trim(), draft.why.trim(), draft.what.trim()];
  const plan = kind === "plan";
  const tooLong = (text: string, max: number) => text.length > max && t("report.tooLong", { length: text.length, max });
  const wrong = {
    title: title.length < 3 ? t("ideas.form.needTitle") : tooLong(title, MAX.title),
    why: !why ? t("ideas.form.needWhy") : tooLong(why, MAX.why),
    what: plan && (!what ? t("ideas.form.needWhat") : tooLong(what, MAX.what)),
  };
  /** What was chosen can be put away meanwhile. */
  const softwareId = !list || choices.some((s) => s.id === draft.softwareId) ? draft.softwareId : null;
  const submit = () => {
    const incomplete = !!(wrong.title || wrong.why || wrong.what);
    setTried(incomplete);
    if (incomplete) return void requestAnimationFrame(() => box.current?.querySelector<HTMLElement>("[aria-invalid]")?.focus());
    if (!phase && !tooLate) onSend({ title, why, what, softwareId });
  };
  return (
    <Dialog
      title={heading}
      busy={!!phase}
      onClose={onClose}
      onSubmit={submit}
      footer={
        <>
          <Button variant="secondary" disabled={!!phase} onClick={onClose}>{t(tooLate ? "common.close" : "common.cancel")}</Button>
          {!tooLate && <Button type="submit" loading={!!phase}>{action}</Button>}
        </>
      }
    >
      <div ref={box} className="space-y-5">
        <Field label={t(`ideas.form.title.${kind}`)} error={tried && wrong.title}>
          {(f) => <Input {...f} readOnly={!!phase} autoComplete="off" value={draft.title} placeholder={t(`ideas.form.example.${kind}`)} onChange={(e) => set({ title: e.target.value })} />}
        </Field>
        <Field label={t(`ideas.form.why.${kind}`)} hint={plan && t("ideas.form.whyHint")} error={tried && wrong.why}>
          {(f) => <Textarea {...f} readOnly={!!phase} value={draft.why} onChange={(e) => set({ why: e.target.value })} />}
        </Field>
        {plan && (
          <Field label={t("ideas.form.what")} hint={t("ideas.form.whatHint")} error={tried && wrong.what}>
            {(f) => <Textarea {...f} readOnly={!!phase} value={draft.what} onChange={(e) => set({ what: e.target.value })} />}
          </Field>
        )}
        <SoftwareField choices={choices} value={softwareId} disabled={!!phase} onPick={(id) => set({ softwareId: id })} />
        <div>
          {plan && <p className="mb-1.5 font-semibold">{t("ideas.form.sketch")}</p>}
          <Screenshots form={form} />
        </div>
        <p className="flex gap-3 rounded-md bg-surface-2 px-3.5 py-3">
          <UsersRound className="mt-0.5 size-5 shrink-0 text-link" strokeWidth={1.8} aria-hidden />
          <span><span className="font-semibold">{t("ideas.form.everyone")}</span> {t("ideas.form.everyoneText")}</span>
        </p>
        {!!form.error && !tooLate && <Reason form={form} />}
        {tooLate && <Alert ref={intoSight} tone="warn">{tooLate}</Alert>}
        {form.calledOff && <Alert ref={intoSight} tone="warn">{t("report.calledOff")}</Alert>}
      </div>
    </Dialog>
  );
}

interface NewProps {
  kind: ProposalKind;
  /** It begins with this one. */
  software: number | null;
  onClose: () => void;
  /** It is in, and they have read that. With `look` they want to see it. */
  onMade: (id: number, look: boolean) => void;
}
/** What somebody typed is there again when they come back, until it is sent. */
export function NewProposal({ kind, software, onClose, onMade }: NewProps) {
  const { t } = useTranslation();
  const form = useSending<Draft, Proposal>(`proposal.${kind}`, EMPTY, pictures);
  const { sent } = form;
  useEffect(() => void (software && form.change({ softwareId: software })), [software]);
  if (sent) {
    const close = (look: boolean) => () => (form.seen(), onMade(sent.id, look));
    return (
      <Dialog
        key="sent"
        title={t(`ideas.sent.title.${kind}`)}
        onClose={close(false)}
        footer={
          <>
            <Button variant="secondary" onClick={close(false)}>{t("common.close")}</Button>
            <Button onClick={close(true)} data-autofocus>{t(`ideas.sent.view.${kind}`)}</Button>
          </>
        }
      >
        <div className="flex items-center gap-5 pb-2">
          <Ring value={0.06} size={84} />
          <div className="min-w-0 space-y-1.5">
            <p className="font-semibold">{t("ideas.sent.text")}</p>
            <p className="text-muted">{t("ideas.sent.next")}</p>
          </div>
        </div>
      </Dialog>
    );
  }
  const send = ({ what, ...values }: Values) =>
    void form.send({
      // The server knows the same idea again when only the answer got lost, so sending it twice makes one.
      post: (attachmentIds) => change({ on: PROPOSALS, call: () => post<Proposal>(PROPOSALS.url, { kind, ...values, ...(kind === "plan" && { what }), attachmentIds }) }),
      onSent: followIdeas,
      outcome: ({ id }) => ({ text: `ideas.sent.short.${kind}`, to: `/say?idea=${id}`, link: `ideas.sent.view.${kind}` }),
      title: values.title,
      page: `/say?new=${kind}`,
      failed: { text: "ideas.sent.not", link: "ideas.sent.back" },
    });
  return <Fields key="fields" kind={kind} form={form} heading={t(`ideas.make.${kind}`)} action={t(`ideas.make.${kind}`)} onClose={() => (form.callOff(), onClose())} onSend={send} />;
}

/** A picture that is in it already only goes when the change is saved, not when somebody takes it off here. */
const kept = { ...pictures, remove: () => undefined };
const valuesOf = (p: Proposal): Values => ({ title: p.title, why: p.why, what: p.what, softwareId: p.software?.id ?? null });

export function ChangeProposal({ proposal: p, onClose }: { proposal: Proposal; onClose: () => void }) {
  const { t } = useTranslation();
  const form = useSending<Draft, Proposal>(`proposal.${p.id}`, EMPTY, kept);
  const { draft, sent } = form;
  // It can have been left halfway, such as by a phone that threw the page away. Then it goes on with that.
  useEffect(() => void (draft.before === null && form.change({ ...valuesOf(p), attachments: p.pictures, before: JSON.stringify([valuesOf(p), p.pictures.map(({ id }) => id)]) })), []);
  useEffect(() => void (sent && (form.seen(), onClose())), [sent]);
  if (draft.before === null) return null;
  const [was, had] = JSON.parse(draft.before) as [Values, string[]];
  const send = (values: Values) =>
    void form.send({
      // Only what is different, so nobody undoes what somebody else did meanwhile.
      post: (ids) => {
        const fields = Object.fromEntries(Object.entries(values).filter(([key, value]) => was[key as keyof Values] !== value));
        const all = { ...fields, ...(ids.join() !== had.join() && { attachmentIds: ids }) };
        return change({ on: PROPOSALS, call: async () => (Object.keys(all).length ? patch<Proposal>(proposalUrl(p.id), all) : p) });
      },
      onSent: followIdeas,
      outcome: () => ({ text: "ideas.saved", to: `/say?idea=${p.id}`, link: "projects.look" }),
      title: p.title,
      page: `/say?idea=${p.id}`,
      failed: { text: "sending.notDone", link: "projects.look" },
    });
  const drop = () => {
    form.callOff();
    form.change(EMPTY);
    onClose();
  };
  return <Fields kind={p.kind} form={form} heading={t(`ideas.change.${p.kind}`)} action={t("common.save")} software={p.software} tooLate={!p.can.change && t("ideas.tooLate.change")} onClose={drop} onSend={send} />;
}

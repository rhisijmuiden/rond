import { Alert, Button, Card, Field, Reason, Textarea, cx, intoSight, post, useSending, useSession } from "@rond/ui";
import { Lock, MessageCircle } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import type { Ticket } from "../contract";
import { Screenshots } from "../screenshots/Screenshots";
import { pictures } from "../screenshots/pictures";
import { catchUp, showTicket, ticketUrl } from "./actions";
import { EMPTY, MAX, hasArrived, type Draft, type Mode } from "./answer";
import { lastOf } from "./mark";
import { useNamesIn } from "./parts";

export interface Sent {
  ticket: Ticket;
  /** What to read aloud. Not when a dialog sent it: then the status says it. */
  text?: string;
}

const TAB: Record<Mode, string> = { reply: "border-brand bg-brand-soft text-link", note: "border-warn bg-warn-soft text-warn" };
const ICON = { reply: MessageCircle, note: Lock };

/** What someone can write here, and who reads a reply: the reporter, or for the reporter whoever is on it. */
function useReader(ticket: Ticket): { modes: Mode[]; reader: string } {
  const { t } = useTranslation();
  const { user } = useSession();
  const names = useNamesIn(ticket);
  const { reporter, assignee, can } = ticket;
  const may = (modes: Mode[]) => modes.filter((mode) => can[mode]);
  if (reporter?.id === user!.id) return { modes: may(["reply"]), reader: (assignee && assignee.id !== user!.id && names.get(assignee.id)) || t("who.theFixers") };
  // Nobody reads a reply to an account that was deleted.
  if (!reporter) return { modes: may(["note"]), reader: t("who.theReporter") };
  return { modes: may(["reply", "note"]), reader: names.get(reporter.id)! };
}

/** The unsent answer under a ticket: the box and the dialogs that close the ticket or open it again are about the same one. */
export function useAnswer(ticket: Ticket) {
  const { modes, reader } = useReader(ticket);
  const form = useSending<Draft, Sent>(`reply.${ticket.id}`, EMPTY, pictures);
  return { form, modes, reader, mode: modes.length > 1 ? form.draft.mode : (modes[0] ?? null) };
}

/**
 * A reply to the reporter, or a note that only staff can read. Who can write both chooses first, every time: the
 * colour, the words above the text and the button all say who is going to read it.
 */
export function Composer({ ticket }: { ticket: Ticket }) {
  const { t } = useTranslation();
  const { user } = useSession();
  const { form, modes, reader, mode } = useAnswer(ticket);
  const { draft, change, phase, error, sent } = form;
  const [tried, setTried] = useState(false);
  const text = useRef<HTMLTextAreaElement>(null);
  const choice = useRef<HTMLDivElement>(null);
  // The button that was pressed is gone. Whoever is somewhere else by now stays there.
  useLayoutEffect(() => {
    if (sent && document.activeElement === document.body) choice.current?.focus({ preventScroll: true });
  }, [sent]);
  const arrived = !!error && hasArrived(ticket, { ...draft, mode }, user!.id);
  useEffect(() => {
    if (!arrived) return;
    form.callOff();
    change(EMPTY);
  }, [arrived]);

  if (modes.length === 0) return null;
  const both = modes.length > 1;
  const note = mode === "note";
  const mayAsk = both && mode === "reply" && ticket.status !== "done";
  const body = draft.body.trim();
  const wrong = !body ? t(note ? "composer.emptyNote" : "composer.emptyReply") : body.length > MAX && t("report.tooLong", { length: body.length, max: MAX });

  const choose = (next: Mode) => {
    change(next === "note" ? { mode: next, step: null } : { mode: next });
    requestAnimationFrame(() => {
      text.current?.focus();
      text.current?.setSelectionRange(draft.body.length, draft.body.length); // to go on with what is there
    });
  };
  const send = (e: FormEvent) => {
    e.preventDefault();
    setTried(!!wrong);
    if (wrong) return text.current?.focus();
    const message = { body, note, waiting: mayAsk && draft.asks };
    change({ step: null, after: lastOf(ticket.messages) });
    void form.send({
      post: async (attachmentIds) => ({ text: note ? "composer.saved" : "composer.sent", ticket: await post<Ticket>(`${ticketUrl(ticket.id)}/messages`, { ...message, attachmentIds }).catch(catchUp) }),
      onSent: (answer) => void showTicket(answer.ticket),
      outcome: () => ({ text: note ? "composer.savedShort" : "composer.sentShort" }),
      title: ticket.title,
      page: `/tickets/${ticket.id}`,
    });
  };

  return (
    <Card className={cx("@container p-4 [overflow-wrap:anywhere] transition-colors md:p-5", note && "border-warn/50 bg-warn-soft")}>
      {both && (
        <div ref={choice} tabIndex={-1} role="group" aria-label={t("composer.who")} className="grid gap-2.5 outline-none @min-[480px]:grid-cols-2">
          {modes.map((m) => {
            const Icon = ICON[m];
            return (
              <button
                key={m}
                type="button"
                aria-pressed={mode === m}
                disabled={phase === "message"}
                onClick={() => choose(m)}
                className={cx("flex min-h-14 items-center gap-3 rounded-md border px-3.5 py-2 text-left transition-colors disabled:opacity-60", mode === m ? TAB[m] : "border-line bg-surface hover:border-brand-light")}
              >
                <Icon className="size-5 shrink-0" strokeWidth={1.8} aria-hidden />
                <span className="min-w-0">
                  <span className="block font-semibold">{m === "reply" ? t("composer.replyTo", { name: reader }) : t("composer.note")}</span>
                  <span className={cx("block text-small", mode !== m && "text-muted")}>{t(m === "reply" ? "composer.replyHint" : "composer.noteHint", { name: reader })}</span>
                </span>
              </button>
            );
          })}
        </div>
      )}
      {mode && (
        <form onSubmit={send} noValidate className={cx("space-y-3.5", both && "mt-3.5")}>
          <Field label={<span className={cx(both && "sr-only")}>{note ? t("composer.note") : t("composer.replyTo", { name: reader })}</span>} error={tried && wrong} className={cx(both && "-mt-1.5")}>
            {(f) => <Textarea {...f} ref={text} readOnly={!!phase} value={draft.body} onChange={(e) => change({ body: e.target.value })} placeholder={t(note ? "composer.notePlaceholder" : "composer.replyPlaceholder")} />}
          </Field>
          <Screenshots form={form} compact />
          {mayAsk && (
            <label className="flex cursor-pointer items-start gap-2.5">
              <input type="checkbox" disabled={phase === "message"} checked={draft.asks} onChange={(e) => change({ asks: e.target.checked, step: null })} className="mt-0.5 size-[18px] shrink-0 accent-brand" />
              <span className="min-w-0">
                <span className="font-semibold">{t("composer.asks")}</span>
                <span className="block text-small text-muted">{t("composer.asksHint", { name: reader })}</span>
                {ticket.reporterReachable === false && <span className="block text-small text-warn">{t("composer.noAddress", { name: reader })}</span>}
              </span>
            </label>
          )}
          {!!error && <Reason form={form} />}
          {form.calledOff && (
            <Alert ref={intoSight} tone="warn" className="scroll-mb-40">
              {t("report.calledOff")}
            </Alert>
          )}
          <div className="flex flex-wrap items-center justify-end gap-x-4 gap-y-3">
            {ticket.can.reopen && !note && <p className="mr-auto max-w-sm text-small text-muted">{t("composer.closedHint")}</p>}
            {note ? (
              <Button type="submit" variant="secondary" loading={!!phase} icon={<Lock className="size-4" aria-hidden />} className="border-warn! text-warn max-sm:w-full">
                {t("composer.saveNote")}
              </Button>
            ) : (
              <Button type="submit" loading={!!phase} className="py-2 whitespace-normal! max-sm:w-full">
                {t("composer.sendTo", { name: reader })}
              </Button>
            )}
          </div>
        </form>
      )}
      {/* Somebody can drop a picture on the page before they choose. */}
      {!mode && (
        <div hidden={draft.attachments.length + form.uploads.length === 0 && !form.remark} className="mt-3.5">
          <Screenshots form={form} compact />
        </div>
      )}
      <p role="status" className="sr-only">
        {sent?.text && t(sent.text, { name: reader })}
      </p>
    </Card>
  );
}

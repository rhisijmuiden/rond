import { Alert, Button, Card, Textarea, cx, post, useDraft, useErrorText, useSession } from "@rond/ui";
import { Lock, MessageCircle } from "lucide-react";
import { useId, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import type { Attachment, Ticket } from "../contract";
import { Screenshots } from "../screenshots/Screenshots";
import { useUploads } from "../screenshots/useUploads";
import { changeTicket, ticketUrl } from "./actions";
import { useNamesIn } from "./parts";

type Mode = "reply" | "note";
interface Draft {
  /** null: nothing chosen yet, so nothing can go to the wrong people. */
  mode: Mode | null;
  body: string;
  /** The reply asks the reporter something. */
  asks: boolean;
  attachments: Attachment[];
}
const EMPTY: Draft = { mode: null, body: "", asks: false, attachments: [] };
const MAX = 5000;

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

/**
 * A reply to the reporter, or a note that only staff can read. Who can write both chooses first, every time: the
 * colour, the words above the text and the button all say who is going to read it.
 */
export function Composer({ ticket }: { ticket: Ticket }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const { modes, reader } = useReader(ticket);
  const id = useId();
  const [draft, change, clear] = useDraft<Draft>(`reply.${ticket.id}`, EMPTY);
  const uploads = useUploads(draft.attachments, (attachments) => change({ attachments }));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  const text = useRef<HTMLTextAreaElement>(null);
  const choice = useRef<HTMLDivElement>(null);

  if (modes.length === 0) return null;
  const both = modes.length > 1;
  const mode = both ? draft.mode : modes[0]!;
  const note = mode === "note";
  const mayAsk = both && mode === "reply" && ticket.status !== "done";

  const choose = (next: Mode) => {
    change({ mode: next });
    requestAnimationFrame(() => text.current?.focus());
  };
  const send = async (e: FormEvent) => {
    e.preventDefault();
    const body = draft.body.trim();
    setProblem(null);
    setSaid("");
    if (!body || body.length > MAX) {
      setProblem(body ? t("report.tooLong", { length: body.length, max: MAX }) : t(note ? "composer.emptyNote" : "composer.emptyReply"));
      return text.current?.focus();
    }
    setBusy(true);
    try {
      const attachments = await uploads.settled();
      if (!attachments) return setProblem(t("screenshots.failed"));
      await changeTicket(post<Ticket>(`${ticketUrl(ticket.id)}/messages`, { body, note, waiting: mayAsk && draft.asks, attachmentIds: attachments.map((a) => a.id) }));
      clear();
      setSaid(note ? t("composer.saved") : t("composer.sent", { name: reader }));
      choice.current?.focus(); // the button that was pressed is gone
    } catch (err) {
      setProblem(errorText(err));
    } finally {
      setBusy(false);
    }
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
                onClick={() => choose(m)}
                className={cx("flex min-h-14 items-center gap-3 rounded-md border px-3.5 py-2 text-left transition-colors", mode === m ? TAB[m] : "border-line bg-surface hover:border-brand-light")}
              >
                <Icon className="size-5 shrink-0" strokeWidth={1.8} aria-hidden />
                <span className="min-w-0">
                  <span className="block font-semibold">{m === "reply" ? t("composer.replyTo", { name: reader }) : t("composer.note")}</span>
                  <span className={cx("block text-[13px]", mode !== m && "text-muted")}>{t(m === "reply" ? "composer.replyHint" : "composer.noteHint", { name: reader })}</span>
                </span>
              </button>
            );
          })}
        </div>
      )}
      {mode && (
        <form onSubmit={(e) => void send(e)} noValidate className={cx("space-y-3.5", both && "mt-3.5")}>
          <div>
            <label htmlFor={id} className={both ? "sr-only" : "mb-1.5 block font-semibold"}>
              {note ? t("composer.note") : t("composer.replyTo", { name: reader })}
            </label>
            <Textarea ref={text} id={id} readOnly={busy} value={draft.body} onChange={(e) => change({ body: e.target.value })} placeholder={t(note ? "composer.notePlaceholder" : "composer.replyPlaceholder")} />
          </div>
          <Screenshots uploads={uploads} compact />
          {mayAsk && (
            <label className="flex cursor-pointer items-start gap-2.5">
              <input type="checkbox" checked={draft.asks} onChange={(e) => change({ asks: e.target.checked })} className="mt-0.5 size-[18px] shrink-0 accent-brand" />
              <span className="min-w-0">
                <span className="font-semibold">{t("composer.asks")}</span>
                <span className="block text-[13px] text-muted">{t("composer.asksHint", { name: reader })}</span>
              </span>
            </label>
          )}
          {problem && <Alert tone="bad">{problem}</Alert>}
          <div className="flex flex-wrap items-center justify-end gap-x-4 gap-y-3">
            {ticket.can.reopen && !note && <p className="mr-auto max-w-sm text-[13px] text-muted">{t("composer.closedHint")}</p>}
            {note ? (
              <Button type="submit" variant="secondary" loading={busy} icon={<Lock className="size-4" aria-hidden />} className="border-warn! text-warn max-sm:w-full">
                {t("composer.saveNote")}
              </Button>
            ) : (
              <Button type="submit" loading={busy} className="py-2 whitespace-normal! max-sm:w-full">
                {t("composer.sendTo", { name: reader })}
              </Button>
            )}
          </div>
        </form>
      )}
      <p role="status" className="sr-only">
        {said}
      </p>
    </Card>
  );
}

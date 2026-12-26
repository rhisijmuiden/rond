import { Alert, At, Button, Card, Chip, ConfirmDialog, LoadFailed, Loading, Mono, More, cx, dismiss, post, refreshLive, setLive, takesRoom, tell, useLive } from "@rond/ui";
import { Check, MessageSquarePlus, Plus, RefreshCw } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { MailInPile, Mailbox, Mails } from "../contract";
import { TicketLink } from "../tickets/parts";
import { AddDialog, ReportDialog } from "./dialogs";
import { URL } from "./Status";

const MAILS = `${URL}/mails`;
const TITLE = "mails-title";
const room = takesRoom("--chosen");

/** What somebody wrote. Whoever wants to fool us can write that too, so nothing in it is a link. */
function Words({ children }: { children: string }) {
  const { t } = useTranslation();
  const [all, setAll] = useState(false);
  const long = children.length > 450 || children.split("\n").length > 6;
  return (
    <div className="border-l-2 border-control pl-3">
      <p className={cx("max-w-prose whitespace-pre-wrap [overflow-wrap:anywhere]", long && !all && "line-clamp-6")}>{children}</p>
      {long && !all && (
        <button type="button" onClick={() => setAll(true)} className="mt-1 min-h-6 text-small font-semibold text-link underline underline-offset-3">
          {t("mailbox.pile.more")}
        </button>
      )}
    </div>
  );
}

interface MailProps {
  mail: MailInPile;
  /** Only where several can go at once. */
  ticked?: boolean;
  onTick?: (on: boolean) => void;
  onReport: () => void;
  onAdd: () => void;
  onAgain: () => Promise<void>;
  /** Only for what waits. */
  onDone?: () => Promise<void>;
}

function Mail({ mail, ticked, onTick, onReport, onAdd, onAgain, onDone }: MailProps) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState<"again" | "done" | null>(null);
  const { reason, sender, receivedAt, text, ticket, detail } = mail;
  const subject = mail.subject || t("mailbox.pile.noSubject");
  const name = sender.name ?? sender.person?.name;
  const run = (what: "again" | "done", work: () => Promise<void>) => async () => {
    setBusy(what);
    await work();
    setBusy(null);
  };
  return (
    <li id={`mail-${mail.id}`} tabIndex={-1} className="grid scroll-mt-5 gap-x-10 gap-y-3 border-b border-line py-4 outline-none last:border-b-0 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.9fr)]">
      <div className="flex gap-3">
        {onTick && (
          <label className="-m-2.5 self-start p-2.5">
            <input type="checkbox" checked={ticked} onChange={(e) => onTick(e.target.checked)} aria-label={t("mailbox.pile.choose", { subject })} className="block size-[18px] accent-brand" />
          </label>
        )}
        <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
          <Chip tone={reason === "unsure" ? "warn" : "neutral"} className="whitespace-normal!">
            {t(`mailbox.reasons.${reason}.name`)}
          </Chip>
          <h3 className="mt-1.5 text-[0.9375rem] leading-snug font-semibold">{subject}</h3>
          <p className="mt-1 text-small text-muted *:block">
            <span>{name ?? t("mailbox.pile.nobody")}</span>
            {sender.address !== name && <span>{sender.address}</span>}
            <At iso={receivedAt} />
          </p>
        </div>
      </div>
      <div className="min-w-0 space-y-3">
        {text && <Words>{text}</Words>}
        {onDone && <p className="max-w-prose text-small text-muted">{t(`mailbox.reasons.${reason}.text`)}</p>}
        {ticket && (
          <p className="text-small [overflow-wrap:anywhere]">
            {t("mailbox.pile.belongs")}{" "}
            <TicketLink ticket={ticket.id} className="font-semibold text-link underline underline-offset-3">
              {`${ticket.id}: ${ticket.title}`}
            </TicketLink>
          </p>
        )}
        {detail && (
          <More title={t("mailbox.pile.detail")}>
            <Mono className="block whitespace-pre-wrap">{detail}</Mono>
          </More>
        )}
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" icon={<Plus className="size-4" aria-hidden />} onClick={onReport}>
            {t("mailbox.report")}
          </Button>
          <Button size="sm" variant="secondary" icon={<MessageSquarePlus className="size-4" aria-hidden />} onClick={onAdd}>
            {t("mailbox.add")}
          </Button>
          <Button size="sm" variant="ghost" loading={busy === "again"} disabled={busy === "done"} icon={<RefreshCw className="size-4" aria-hidden />} onClick={run("again", onAgain)}>
            {t("mailbox.again")}
          </Button>
          {onDone && (
            <Button size="sm" variant="ghost" loading={busy === "done"} disabled={busy === "again"} icon={<Check className="size-4" aria-hidden />} onClick={run("done", onDone)}>
              {t("mailbox.done")}
            </Button>
          )}
        </div>
      </div>
    </li>
  );
}

/** The mails that became no ticket and no message: what waits for somebody, and folded below that what Rond does nothing with. */
export function Piles({ mailbox }: { mailbox: Mailbox }) {
  const { t } = useTranslation();
  const { data, error, refresh } = useLive<Mails>(MAILS);
  const [ticked, setTicked] = useState<number[]>([]);
  const [asking, setAsking] = useState(false);
  const [open, setOpen] = useState<{ mail: MailInPile; what: "report" | "add" } | null>(null);
  if (!data) return error ? <LoadFailed onRetry={refresh} /> : <Loading />;
  const { check, other } = data;
  // Somebody else can have done one meanwhile.
  const chosen = check.map((mail) => mail.id).filter((id) => ticked.includes(id));

  /** These are off the list, and with them the button that was pressed: on with the next one. */
  const goOn = (gone: number[]) => {
    const last = check.findLastIndex((mail) => gone.includes(mail.id));
    const next = check.slice(last + 1).concat(check.slice(0, last).reverse()).find((mail) => !gone.includes(mail.id));
    if (last >= 0) requestAnimationFrame(() => document.getElementById(next ? `mail-${next.id}` : TITLE)?.focus());
  };
  const show = (mails: Mails) => {
    setLive(MAILS, mails);
    void refreshLive("/api/", MAILS);
  };
  const failed = (e: unknown) => {
    void refreshLive("/api/");
    throw e;
  };
  const done = async (ids: number[]) => {
    show(await post<Mails>(`${MAILS}/done`, { ids }).catch(failed));
    goOn(ids);
  };
  /** At the bottom of the window: the mail itself can be off the list. */
  const say = ({ id, subject }: MailInPile, text: string, more?: { to: string; link: string } | { error: unknown }) => {
    const form = `mail.${id}`;
    dismiss((outcome) => outcome.form === form); // that was about the time before
    tell({ form, title: subject || t("mailbox.pile.noSubject"), text, ...more });
  };
  const again = async (mail: MailInPile) => {
    const mails = await post<Mails>(`${MAILS}/${mail.id}/again`).catch(failed);
    show(mails);
    const stays = [...mails.check, ...mails.other].some(({ id }) => id === mail.id);
    say(mail, stays ? "mailbox.still" : "mailbox.through");
    if (!stays) goOn([mail.id]);
  };
  const attempt = (mail: MailInPile, work: Promise<void>) => work.catch((error: unknown) => say(mail, "sending.notDone", { error }));
  const actions = (mail: MailInPile) => ({
    mail,
    onReport: () => setOpen({ mail, what: "report" }),
    onAdd: () => setOpen({ mail, what: "add" }),
    onAgain: () => attempt(mail, again(mail)),
  });
  /** It is in a ticket now. */
  const placed = async (mail: MailInPile, ticketId: number, text: string) => {
    say(mail, text, { to: `/tickets/${ticketId}`, link: "tickets.view" });
    await refreshLive("/api/");
    goOn([mail.id]);
  };
  const Dialog = open?.what === "add" ? AddDialog : ReportDialog;

  return (
    <div className="space-y-3">
      {check.length > 0 && (
        <Card>
          <header className={cx("space-y-3 px-5 pt-5 md:px-[22px]", check.length > 1 ? "pb-1" : "border-b border-line pb-3")}>
            <div>
              <h2 id={TITLE} tabIndex={-1} className="text-lg leading-snug tracking-tight outline-none">
                {t("mailbox.pile.title")}
              </h2>
              <p className="mt-1 max-w-prose text-small text-muted">
                {t("mailbox.pile.intro")} {mailbox.check > check.length && t("mailbox.pile.rest", { shown: check.length, count: mailbox.check })}
              </p>
            </div>
            {mailbox.allUnsure && <Alert tone="warn">{t("mailbox.pile.allUnsure")}</Alert>}
          </header>
          {check.length > 1 && (
            // Stays in sight for who chooses one further down.
            <div ref={chosen.length > 0 ? room : undefined} className={cx("flex min-h-14 flex-wrap items-center gap-x-4 gap-y-2 border-b border-line bg-surface px-5 py-2 md:px-[22px]", chosen.length > 0 && "sticky top-(--standstill,0px) z-2")}>
              <label className="flex min-h-6 items-center gap-3 text-small font-semibold">
                <input type="checkbox" checked={chosen.length === check.length} onChange={(e) => setTicked(e.target.checked ? check.map((mail) => mail.id) : [])} className="size-[18px] accent-brand" />
                {t("mailbox.pile.all")}
              </label>
              <div role="status">
                {chosen.length > 0 && (
                  <Button size="sm" variant="secondary" icon={<Check className="size-4" aria-hidden />} onClick={() => setAsking(true)}>
                    {`${t("mailbox.done")} (${chosen.length})`}
                  </Button>
                )}
              </div>
            </div>
          )}
          <ul className="*:px-5 md:*:px-[22px]">
            {check.map((mail) => (
              <Mail
                key={mail.id}
                {...actions(mail)}
                ticked={chosen.includes(mail.id)}
                onTick={check.length > 1 ? (on) => setTicked(on ? [...chosen, mail.id] : chosen.filter((id) => id !== mail.id)) : undefined}
                onDone={() => attempt(mail, done([mail.id]).then(() => say(mail, "mailbox.gone")))}
              />
            ))}
          </ul>
        </Card>
      )}
      {other.length > 0 && (
        <More title={t("mailbox.pile.other", { count: mailbox.other })} className="bg-surface">
          <p className="mb-2 max-w-prose text-small text-muted">
            {t("mailbox.pile.otherIntro")} {mailbox.other > other.length && t("mailbox.pile.rest", { shown: other.length, count: mailbox.other })}
          </p>
          <ul className="-mx-4 -mb-4 border-t border-line *:px-4">
            {other.map((mail) => (
              <Mail key={mail.id} {...actions(mail)} />
            ))}
          </ul>
        </More>
      )}
      {open && <Dialog mail={open.mail} mailbox={mailbox} url={`${MAILS}/${open.mail.id}`} onClose={() => setOpen(null)} onPlaced={(ticketId, text) => placed(open.mail, ticketId, text)} />}
      {asking && (
        <ConfirmDialog title={t("mailbox.pile.doneAll", { count: chosen.length })} action={t("mailbox.done")} onClose={() => setAsking(false)} onConfirm={() => done(chosen)}>
          {t("mailbox.pile.doneAllText")}
        </ConfirmDialog>
      )}
    </div>
  );
}

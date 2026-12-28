import { Alert, Avatar, Button, Card, IconButton, del, hasRole, post, useErrorText, useSession } from "@rond/ui";
import { LifeBuoy, Undo2, X } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { Person, Ticket } from "../contract";
import { InProject } from "../projects/InProject";
import { changeTicket, ticketUrl, useTake, type Outcome } from "./actions";
import type { Step } from "./answer";
import { HelpDialog, WordDialog, useUnfinished } from "./dialogs";
import { isOn } from "./list";
import { StatusRing, useNamesIn } from "./parts";

/** One or two sentences that say how things stand. The reporter reads them differently from a fixer. */
function useStory(ticket: Ticket, names: ReadonlyMap<number, string>): string {
  const { t, i18n } = useTranslation();
  const { user } = useSession();
  const { status, assignee, reporter, helpers } = ticket;
  if (status === "done") return t("ticket.story.done");
  const waiting = `${assignee && assignee.id !== reporter?.id ? "waiting" : "weWait"}${reporter?.id === user!.id ? "ForYou" : ""}`;
  const now = t(`ticket.story.${status === "waiting" ? waiting : assignee ? "busy" : "free"}`, {
    name: assignee && names.get(assignee.id),
    reporter: reporter ? names.get(reporter.id) : t("who.theReporter"),
  });
  if (helpers.length === 0) return now;
  return `${now} ${t("ticket.story.helpers", { count: helpers.length, names: new Intl.ListFormat(i18n.language).format(helpers.map((h) => names.get(h.id)!)) })}`;
}

function OnIt({ person, role, onRemove }: { person: Person; role: string; onRemove?: () => void }) {
  const { t } = useTranslation();
  const { user } = useSession();
  return (
    <li className="flex items-center gap-3">
      <Avatar id={person.id} name={person.name} />
      <span className="min-w-0 flex-1">
        <span className="block font-semibold [overflow-wrap:anywhere]">{person.name}</span>
        <span className="block text-small text-muted">{role}</span>
      </span>
      {onRemove && (
        <IconButton label={t(person.id === user!.id ? "ticket.stopHelping" : "ticket.endHelp", { name: person.name })} onClick={onRemove} className="-mr-2.5">
          <X className="size-4" aria-hidden />
        </IconButton>
      )}
    </li>
  );
}

/** How it stands, who is on it, and the next step. */
export function StatusCard({ ticket }: { ticket: Ticket }) {
  const { t } = useTranslation();
  const { user } = useSession();
  const errorText = useErrorText();
  const take = useTake();
  const names = useNamesIn(ticket);
  const story = useStory(ticket, names);
  const [open, setOpen] = useState<"help" | Step | null>(null);
  const unfinished = useUnfinished(ticket, !!open);
  if (unfinished && !open) setOpen(unfinished);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<(Outcome & { /** How the ticket was then. */ at: string }) | null>(null);

  const { can, assignee, helpers, reporter } = ticket;
  const staff = hasRole(user, "staff");
  const mine = reporter?.id === user!.id;
  const url = ticketUrl(ticket.id);
  const run = async (name: string, step: () => Promise<Outcome | void>) => {
    setBusy(name);
    setProblem(null);
    try {
      const outcome = await step();
      if (outcome && outcome.tone !== "ok") setProblem({ ...outcome, at: ticket.updatedAt });
    } catch (e) {
      setProblem({ tone: "bad", text: errorText(e), at: ticket.updatedAt });
    }
    setBusy(null);
  };
  const close = () => setOpen(null);
  const closeWord = t(staff ? "ticket.close" : "ticket.solved");
  // What staff write in these dialogs goes to the reporter.
  const readBy = !mine && reporter ? t("composer.replyHint", { name: names.get(reporter.id) }) : undefined;

  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-center gap-4">
        <StatusRing status={ticket.status} size={68} />
        <div className="min-w-28 flex-1 [overflow-wrap:anywhere]" aria-live="polite">
          <h2 className="text-lg leading-snug tracking-tight">{t(`status.${mine && ticket.status === "waiting" ? "waitingForYou" : ticket.status}`)}</h2>
          <p className="text-small text-muted">{story}</p>
        </div>
      </div>
      {(assignee || helpers.length > 0) && (
        <ul className="mt-4 space-y-2.5 border-t border-line pt-4">
          {assignee && <OnIt person={assignee} role={t(ticket.status === "done" ? "ticket.wasOnIt" : "ticket.isOnIt")} />}
          {helpers.map((h) => (
            <OnIt key={h.id} person={h} role={t("ticket.helps")} onRemove={can.help ? () => void run("help", () => changeTicket(ticket, del<Ticket>(`${url}/helpers/${h.id}`))) : undefined} />
          ))}
        </ul>
      )}
      {/* When the ticket has changed since, it did arrive and only the answer got lost. That somebody else was first stays. */}
      {problem && (problem.tone !== "bad" || problem.at === ticket.updatedAt) && (
        <Alert tone={problem.tone} className="mt-4">
          {problem.text}
        </Alert>
      )}
      {(can.take || can.close || can.reopen || can.help || can.release) && (
        <div className="mt-4 grid gap-2.5">
          {can.take && (
            <Button loading={busy === "take"} onClick={() => void run("take", () => take(ticket))}>
              {t("tickets.take")}
            </Button>
          )}
          {can.close && (
            <Button variant={staff && isOn(ticket, user!.id) ? "primary" : "secondary"} onClick={() => setOpen("close")}>
              {closeWord}
            </Button>
          )}
          {can.reopen && (
            <Button variant="secondary" onClick={() => setOpen("reopen")}>
              {t("ticket.reopen")}
            </Button>
          )}
          {(can.help || can.release) && (
            <div className="flex flex-wrap gap-2.5 *:flex-1">
              {can.help && (
                <Button variant="secondary" icon={<LifeBuoy className="size-4" aria-hidden />} onClick={() => setOpen("help")}>
                  {t("ticket.help")}
                </Button>
              )}
              {can.release && (
                <Button variant="secondary" loading={busy === "release"} icon={<Undo2 className="size-4" aria-hidden />} onClick={() => void run("release", () => changeTicket(ticket, post<Ticket>(`${url}/release`)))}>
                  {t("ticket.release")}
                </Button>
              )}
            </div>
          )}
        </div>
      )}
      {staff && <InProject ticket={ticket} />}
      {open === "help" && <HelpDialog ticket={ticket} onClose={close} />}
      {open === "close" && (
        <WordDialog
          ticket={ticket}
          step="close"
          title={closeWord}
          intro={mine ? t("ticket.solvedIntro") : reporter ? t("ticket.closeIntro", { name: names.get(reporter.id) }) : undefined}
          label={t("ticket.closeWord")}
          hint={readBy}
          action={closeWord}
          onClose={close}
        />
      )}
      {open === "reopen" && (
        <WordDialog
          ticket={ticket}
          step="reopen"
          title={t("ticket.reopen")}
          intro={t("ticket.reopenIntro")}
          label={t("ticket.reopenWord")}
          hint={readBy}
          action={t("ticket.reopenSend")}
          required
          onClose={close}
        />
      )}
    </Card>
  );
}

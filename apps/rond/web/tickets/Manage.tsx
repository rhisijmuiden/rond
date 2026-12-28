import { Alert, Button, Card, ConfirmDialog, Field, Pill, Select, Switch, del, patch, put, refreshLive, useErrorText, useInOrder, useLive, useSession } from "@rond/ui";
import { Trash2 } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import type { Category, Ticket } from "../contract";
import { useChoices } from "../software/parts";
import { changeTicket, ticketUrl } from "./actions";
import { ColleagueOptions, useColleagues } from "./dialogs";
import { useNameOf, useNamesIn } from "./parts";

/**
 * A choice that is only made with the button next to it. With the arrow keys someone passes every option on the way,
 * and each of those would be a change with a message to somebody.
 */
function Choice({ label, hint, value, values, action, onSave, children }: { label: string; hint?: ReactNode; value: string; /** What can be picked. */ values: string[]; /** What the button says when this is picked. */ action: (value: string) => string; onSave: (value: string) => Promise<void>; children: ReactNode }) {
  const [chosen, setChosen] = useState<string | null>(null);
  // Meanwhile a colleague can have made the same choice, or taken this one off the list.
  const picked = chosen !== null && chosen !== value && values.includes(chosen) ? chosen : null;
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    await onSave(picked!);
    setBusy(false);
    setChosen(null);
  };
  return (
    <Field label={label} hint={hint}>
      {(f) => (
        <div className="flex gap-2">
          <Select {...f} className="min-w-0 flex-1" value={picked ?? value} onChange={(e) => setChosen(e.target.value)}>
            {children}
          </Select>
          {picked !== null && (
            <Button loading={busy} onClick={() => void save()}>
              {action(picked)}
            </Button>
          )}
        </div>
      )}
    </Field>
  );
}

function DeleteTicket({ ticket }: { ticket: Ticket }) {
  const { t } = useTranslation();
  const { user } = useSession();
  const names = useNamesIn(ticket);
  const navigate = useNavigate();
  const [asking, setAsking] = useState(false);
  const { reporter } = ticket;
  return (
    <>
      <Button variant="ghost" size="sm" className="-ml-3.5 text-bad!" icon={<Trash2 className="size-4" aria-hidden />} onClick={() => setAsking(true)}>
        {t("ticket.delete")}
      </Button>
      {asking && (
        <ConfirmDialog
          title={t("ticket.deleteTitle", { id: ticket.id })}
          action={t("ticket.delete")}
          onClose={() => setAsking(false)}
          onConfirm={async () => {
            await del(ticketUrl(ticket.id));
            // Whoever walked on meanwhile stays there.
            if (window.location.pathname === `/tickets/${ticket.id}`) navigate("/tickets", { replace: true });
            void refreshLive("/api/");
          }}
        >
          {t("ticket.deleteText")}
          {reporter && reporter.id !== user!.id && ` ${t("ticket.deleteUntold", { name: names.get(reporter.id) })}`}
          {ticket.can.close && ` ${t("ticket.closeInstead")}`}
        </ConfirmDialog>
      )}
    </>
  );
}

/** Everything about a ticket that is not its next step: whose it is, what it is about, how urgent. Only what this person may change. */
export function Manage({ ticket }: { ticket: Ticket }) {
  const { t } = useTranslation();
  const nameOf = useNameOf();
  const errorText = useErrorText();
  const inOrder = useInOrder();
  const { user } = useSession();
  const { can, assignee, category, reporter } = ticket;
  const waitingHint = useId();
  /** Only then the reply box can ask something: not when the reporter is gone, and not on your own report. */
  const mayAsk = !!reporter && reporter.id !== user!.id;
  const [problem, setProblem] = useState<{ text: string; /** How the ticket was then. */ at: string } | null>(null);
  /** Shown right away, also when the line is slow. */
  const [next, setNext] = useState<Partial<Pick<Ticket, "status" | "urgent">>>({});
  const { status, urgent } = { ...ticket, ...next };
  // With yourself, to take it over. When that is all, there is nobody to give it to.
  const people = useColleagues(can.assign, user!.id);
  const categories = useLive<{ categories: Category[] }>(can.category ? "/api/categories" : null).data?.categories ?? [];
  const { choices } = useChoices(ticket.software, can.category);
  if (!can.assign && !can.category && !can.status && !can.urgent && !can.delete) return null;

  const save = async (call: Promise<Ticket>) => {
    setProblem(null);
    try {
      await changeTicket(ticket, call);
    } catch (e) {
      setProblem({ text: errorText(e), at: ticket.updatedAt });
    }
  };
  const change = (values: object) => save(patch<Ticket>(ticketUrl(ticket.id), values));
  const flip = async (values: typeof next) => {
    setNext((others) => ({ ...others, ...values }));
    if ((await inOrder(() => change(values))) !== null) setNext({});
  };

  return (
    <Card className="space-y-5 p-5">
      <h2 className="text-lg leading-snug tracking-tight">{t("ticket.manage")}</h2>
      {can.assign && (
        <Choice label={t("ticket.assign")} hint={people.length === 1 && t("team.alone")} action={(id) => t(id ? "ticket.assignSave" : "ticket.assignNobody")} value={String(assignee?.id ?? "")} values={["", ...people.map((p) => String(p.id))]} onSave={(id) => save(put<Ticket>(`${ticketUrl(ticket.id)}/assignee`, { userId: id ? Number(id) : null }))}>
          <option value="">{t("who.nobody")}</option>
          {assignee && !people.some((p) => p.id === assignee.id) && <option value={assignee.id}>{assignee.name}</option>}
          <ColleagueOptions people={people} ticket={ticket} />
        </Choice>
      )}
      {can.category && (
        <Choice label={t("ticket.category")} action={() => t("ticket.categorySave")} value={String(category.id)} values={categories.map((c) => String(c.id))} onSave={(id) => change({ categoryId: Number(id) })}>
          {!categories.some((c) => c.id === category.id) && <option value={category.id}>{nameOf(category.name)}</option>}
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {nameOf(c.name)}
            </option>
          ))}
        </Choice>
      )}
      {can.category && choices.length > 0 && (
        <Choice label={t("software.which")} action={(id) => t(id ? "software.put" : "software.takeOff")} value={String(ticket.software?.id ?? "")} values={["", ...choices.map((s) => String(s.id))]} onSave={(id) => change({ softwareId: Number(id) || null })}>
          <option value="">{t("software.none")}</option>
          {choices.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </Choice>
      )}
      {can.status && (
        <fieldset>
          <legend className="mb-1.5 font-semibold">{t("ticket.progress")}</legend>
          <div className="flex flex-wrap gap-2">
            {(["busy", "waiting"] as const).map((s) => (
              <Pill key={s} on={status === s} onClick={() => status !== s && void flip({ status: s })} aria-describedby={mayAsk && s === "waiting" ? waitingHint : undefined}>
                {t(`status.${s}`)}
              </Pill>
            ))}
          </div>
          {mayAsk && (
            <p id={waitingHint} className="mt-2 text-small text-muted">
              {t("ticket.waitingHint")}
            </p>
          )}
        </fieldset>
      )}
      {can.urgent && <Switch checked={urgent} onChange={(on) => void flip({ urgent: on })} label={t("status.urgent")} description={t("ticket.urgentHint")} />}
      {/* When the ticket has changed since, it did arrive and only the answer got lost. */}
      {problem?.at === ticket.updatedAt && <Alert tone="bad">{problem.text}</Alert>}
      {can.delete && (
        <div className="border-t border-line pt-3">
          <DeleteTicket ticket={ticket} />
        </div>
      )}
    </Card>
  );
}

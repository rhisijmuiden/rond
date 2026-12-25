import { Alert, Button, Dialog, Field, Select, Textarea, useErrorText, useLive } from "@rond/ui";
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { Colleague, Team, Ticket } from "../contract";
import { useNameOf } from "./parts";

/** Everyone who can work on tickets, once someone may choose from them. */
export const useColleagues = (wanted: boolean, /** You, to choose yourself as well. */ me?: number) => useLive<Team>(wanted ? "/api/team" : null).data?.people.filter((p) => p.reachable || p.id === me) ?? [];

/** The options of a list of colleagues: first who knows about this category, each with how much they have on their plate. */
export function ColleagueOptions({ people, ticket }: { people: Colleague[]; ticket: Ticket }) {
  const { t } = useTranslation();
  const nameOf = useNameOf();
  const knows = (p: Colleague) => p.categoryIds.includes(ticket.category.id);
  const option = (p: Colleague) => (
    <option key={p.id} value={p.id}>
      {p.name} ({t("team.open", { count: p.assigned })})
    </option>
  );
  const [experts, others] = [people.filter(knows), people.filter((p) => !knows(p))];
  if (experts.length === 0 || others.length === 0) return people.map(option);
  return (
    <>
      <optgroup label={t("ticket.knowsAbout", { category: nameOf(ticket.category.name) })}>{experts.map(option)}</optgroup>
      <optgroup label={t("ticket.otherPeople")}>{others.map(option)}</optgroup>
    </>
  );
}

/** A dialog that does one thing with a ticket. It stays open with the reason when that fails. */
function ActionDialog({ title, action, ready = true, onClose, onAct, children }: { title: string; /** The word on the button. */ action: string; ready?: boolean; onClose: () => void; onAct: () => Promise<void>; children: ReactNode }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const act = async () => {
    setBusy(true);
    setProblem(null);
    try {
      await onAct();
      onClose();
    } catch (e) {
      setProblem(errorText(e));
      setBusy(false);
    }
  };
  return (
    <Dialog
      title={title}
      onClose={onClose}
      onSubmit={() => ready && !busy && void act()}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" loading={busy} disabled={!ready}>
            {action}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        {children}
        {problem && <Alert tone="bad">{problem}</Alert>}
      </div>
    </Dialog>
  );
}

const MAX = 5000;

/** Asks a colleague along. The question becomes a note, so the reporter does not see it. */
export function HelpDialog({ ticket, onClose, onAsk }: { ticket: Ticket; onClose: () => void; onAsk: (userId: number, body?: string) => Promise<void> }) {
  const { t } = useTranslation();
  const [userId, setUserId] = useState("");
  const [body, setBody] = useState("");
  const busyWithIt = new Set([ticket.assignee?.id, ...ticket.helpers.map((h) => h.id)]);
  const people = useColleagues(true).filter((p) => !busyWithIt.has(p.id));
  return (
    <ActionDialog title={t("ticket.help")} action={t("ticket.helpSend")} ready={!!userId} onClose={onClose} onAct={() => onAsk(Number(userId), body.trim() || undefined)}>
      <p>{t(ticket.assignee ? "ticket.helpIntro" : "ticket.helpIntroFree")}</p>
      <Field label={t("ticket.helpWho")}>
        {(f) => (
          <Select {...f} value={userId} onChange={(e) => setUserId(e.target.value)}>
            <option value="" disabled>
              {t("ticket.pickPerson")}
            </option>
            <ColleagueOptions people={people} ticket={ticket} />
          </Select>
        )}
      </Field>
      <Field label={t("ticket.helpWhat")} hint={t("ticket.helpWhatHint")} optional>
        {(f) => <Textarea {...f} maxLength={MAX} value={body} onChange={(e) => setBody(e.target.value)} />}
      </Field>
    </ActionDialog>
  );
}

/** Closes the ticket, or opens it again. What is written here goes to the other side as a reply. */
export function WordDialog({ title, intro, label, hint, action, required, onClose, onAct }: { title: string; intro?: string; label: string; hint?: string; action: string; /** Without a word from the person it cannot go on. */ required?: boolean; onClose: () => void; onAct: (body?: string) => Promise<void> }) {
  const [body, setBody] = useState("");
  const text = body.trim();
  return (
    <ActionDialog title={title} action={action} ready={!required || !!text} onClose={onClose} onAct={() => onAct(text || undefined)}>
      {intro && <p>{intro}</p>}
      <Field label={label} hint={hint} optional={!required}>
        {(f) => <Textarea {...f} maxLength={MAX} value={body} onChange={(e) => setBody(e.target.value)} />}
      </Field>
    </ActionDialog>
  );
}

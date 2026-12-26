import { Alert, Button, Dialog, Field, Reason, Select, Textarea, intoSight, post, useLive, useSending, useSession, type Sending } from "@rond/ui";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Colleague, Team, Ticket } from "../contract";
import { Screenshots } from "../screenshots/Screenshots";
import { pictures } from "../screenshots/pictures";
import { catchUp, showTicket, ticketUrl } from "./actions";
import { EMPTY, HELP, MAX, formFor, hasArrived, hasFailed, isAsked, isIn, type Draft, type Step } from "./answer";
import { useAnswer, type Sent } from "./Composer";
import { lastOf } from "./mark";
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

/** Closes a dialog once its words are in, also when only the answer got lost. Gives what Cancel does. */
function useClosing({ sent, seen, callOff }: Pick<Sending<Draft, Sent>, "sent" | "seen" | "callOff">, arrived: boolean, onClose: () => void) {
  const [before] = useState(sent); // by the box a moment ago, or by this dialog when somebody walked on
  useEffect(() => {
    if (!sent || sent === before) return;
    seen();
    onClose();
  }, [sent]);
  const cancel = () => {
    callOff();
    onClose();
  };
  useEffect(() => {
    if (arrived) cancel();
  }, [arrived]);
  return cancel;
}

const useQuestion = (ticket: Ticket) => useSending<typeof HELP, Sent>(`help.${ticket.id}`, HELP, pictures);

/** Asks a colleague along. The question becomes a note, so the reporter does not see it. */
export function HelpDialog({ ticket, onClose }: { ticket: Ticket; onClose: () => void }) {
  const { t } = useTranslation();
  const { user } = useSession();
  const form = useQuestion(ticket);
  const { draft, change, phase, error } = form;
  const cancel = useClosing(form, !!error && isAsked(ticket, draft, user!.id), onClose);
  const team = useColleagues(true, user!.id);
  const busyWithIt = new Set([user!.id, ticket.assignee?.id, ...ticket.helpers.map((h) => h.id)]);
  const people = team.filter((p) => !busyWithIt.has(p.id));
  const person = people.find((p) => p.id === draft.userId); // who was chosen can have left the list
  const body = draft.body.trim();
  const ready = !!person && body.length <= MAX;
  const ask = () =>
    void form.send({
      post: async () => ({ ticket: await post<Ticket>(`${ticketUrl(ticket.id)}/helpers`, { userId: person!.id, body: body || undefined }).catch(catchUp) }),
      onSent: (answer) => void showTicket(answer.ticket),
      outcome: () => ({ text: "ticket.helpAsked" }),
      title: ticket.title,
      page: `/tickets/${ticket.id}`,
      failed: { text: "ticket.helpFailed", link: "tickets.view" },
    });
  return (
    <Dialog
      title={t("ticket.help")}
      busy={!!phase}
      onClose={cancel}
      onSubmit={() => ready && ask()}
      footer={
        <>
          <Button variant="secondary" disabled={!!phase} onClick={cancel}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" loading={!!phase} disabled={!ready}>
            {t("ticket.helpSend")}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <fieldset disabled={!!phase} className="min-w-0 space-y-5">
          <p>{t(ticket.assignee ? "ticket.helpIntro" : "ticket.helpIntroFree")}</p>
          <Field label={t("ticket.helpWho")} hint={team.length === 1 && t("team.alone")}>
            {(f) => (
              <Select {...f} value={person?.id ?? ""} onChange={(e) => change({ userId: Number(e.target.value) })}>
                <option value="" disabled>
                  {t("ticket.pickPerson")}
                </option>
                <ColleagueOptions people={people} ticket={ticket} />
              </Select>
            )}
          </Field>
          <Field label={t("ticket.helpWhat")} hint={t("ticket.helpWhatHint")} optional error={body.length > MAX && t("report.tooLong", { length: body.length, max: MAX })}>
            {(f) => <Textarea {...f} value={draft.body} onChange={(e) => change({ body: e.target.value })} />}
          </Field>
        </fieldset>
        {!!error && <Reason form={form} />}
      </div>
    </Dialog>
  );
}

/** What was written in the dialog itself, because it could not go along with the answer in the box. */
const useOwnWords = (ticket: Ticket, step: Step) => useSending<Draft, Sent>(`${step}.${ticket.id}`, EMPTY, pictures);

/**
 * The dialog that somebody sent from, and that did not go through after they walked on. It has to come back: the button
 * in the box sends the same words, but does not close the ticket or open it again. A question to a colleague is not
 * anywhere else on the page.
 */
export function useUnfinished(ticket: Ticket, isOpen: boolean): Step | "help" | null {
  const me = useSession().user!.id;
  const forms = [useAnswer(ticket).form, useOwnWords(ticket, "close"), useOwnWords(ticket, "reopen")];
  const question = useQuestion(ticket);
  const asked = !isOpen && !question.phase && isAsked(ticket, question.draft, me);
  const over = isOpen ? undefined : forms.find(({ phase, draft }) => !phase && draft.step && (!ticket.can[draft.step] || hasArrived(ticket, draft, me)));
  useEffect(() => {
    if (!over) return;
    // Only the answer got lost, or somebody else was first. There is nothing left to try again, also when it was undone since.
    over.callOff();
    over.change(isIn(ticket, over.draft, me) ? EMPTY : { step: null });
  }, [over]);
  useEffect(() => {
    if (!asked) return;
    question.callOff();
    question.change(HELP);
  }, [asked]);
  const step = (["close", "reopen"] as const).find((step) => ticket.can[step] && forms.some((form) => hasFailed(form, step)));
  return step ?? (question.error && ticket.can.help && !asked ? "help" : null);
}

interface WordProps {
  ticket: Ticket;
  step: Step;
  title: string;
  intro?: string;
  label: string;
  hint?: string;
  action: string;
  /** Without a word from the person it cannot go on. */
  required?: boolean;
  onClose: () => void;
}

/** Closes the ticket, or opens it again. What is written here goes to the other side as a reply. */
export function WordDialog({ ticket, step, title, intro, label, hint, action, required, onClose }: WordProps) {
  const { t } = useTranslation();
  const { user } = useSession();
  const { form: box, mode } = useAnswer(ticket);
  const own = useOwnWords(ticket, step);
  const [apart] = useState(() => formFor(step, mode, box, own) === own); // once, so that nothing moves while somebody is typing
  const form = apart ? own : box;
  const { draft, change, phase, error } = form;
  const cancel = useClosing(form, !!error && hasArrived(ticket, draft, user!.id), onClose);
  const [tried, setTried] = useState(false);
  const text = useRef<HTMLTextAreaElement>(null);
  useEffect(() => text.current!.setSelectionRange(draft.body.length, draft.body.length), []); // to go on with what is there

  const body = draft.body.trim();
  const needsWords = required || draft.attachments.length + form.uploads.length > 0; // pictures belong to a reply
  const wrong = body ? body.length > MAX && t("report.tooLong", { length: body.length, max: MAX }) : needsWords && t(required ? "composer.emptyReply" : "ticket.pictureAlone");
  const send = () => {
    setTried(!!wrong);
    if (wrong) return text.current?.focus();
    change({ mode: "reply", step, after: lastOf(ticket.messages) });
    void form.send({
      post: async (attachmentIds) => ({ ticket: await post<Ticket>(`${ticketUrl(ticket.id)}/${step}`, { body: body || undefined, attachmentIds }).catch(catchUp) }),
      onSent: (answer) => void showTicket(answer.ticket),
      outcome: () => ({ text: step === "close" ? "ticket.closed" : "ticket.reopened" }),
      title: ticket.title,
      page: `/tickets/${ticket.id}`,
      failed: { text: step === "close" ? "ticket.notClosed" : "ticket.notReopened", link: ticket.reporter?.id === user!.id ? "report.sent.view" : "tickets.view" },
    });
  };
  return (
    <Dialog
      title={title}
      busy={phase === "message"}
      onClose={cancel}
      onSubmit={send}
      footer={
        <>
          <Button variant="secondary" disabled={phase === "message"} onClick={cancel}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" loading={!!phase}>
            {action}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        {intro && <p>{intro}</p>}
        <Field label={label} hint={hint} optional={!needsWords} error={(tried || !!body) && wrong}>
          {(f) => <Textarea {...f} ref={text} readOnly={!!phase} value={draft.body} onChange={(e) => change({ body: e.target.value })} />}
        </Field>
        <Screenshots form={form} compact />
        {!!error && <Reason form={form} />}
        {form.calledOff && (
          <Alert ref={intoSight} tone="warn">
            {t("report.calledOff")}
          </Alert>
        )}
      </div>
    </Dialog>
  );
}

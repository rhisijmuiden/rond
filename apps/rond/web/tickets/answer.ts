import type { Sending } from "@rond/ui";
import type { Attachment, Message, Ticket } from "../contract";

export type Mode = "reply" | "note";
/** The dialogs that take an answer along. */
export type Step = "close" | "reopen";

/** What somebody writes under a ticket, until it is sent. */
export interface Draft {
  /** null: nothing chosen yet, so nothing can go to the wrong people. */
  mode: Mode | null;
  body: string;
  /** The reply asks the reporter something. */
  asks: boolean;
  attachments: Attachment[];
  /** The dialog that it was sent from. Without this only the words would be left when that fails. */
  step: Step | null;
  /** The last message there was when Send was pressed. */
  after: number;
}
export const EMPTY: Draft = { mode: null, body: "", asks: false, attachments: [], step: null, after: 0 };
/** The same for a question to a colleague. Pictures cannot go along with it. */
export const HELP = { userId: null as number | null, body: "", attachments: [] as Attachment[] };
export const MAX = 5000;

type Unsent = Pick<Sending<Draft, unknown>, "draft" | "uploads" | "phase" | "error" | "calledOff">;
const isEmpty = ({ draft, uploads }: Unsent) => !draft.body.trim() && draft.attachments.length + uploads.length === 0;

/** Whether it was sent from this dialog and did not go through. */
export const hasFailed = ({ draft, error, calledOff }: Unsent, step: Step) => draft.step === step && (!!error || calledOff);

/**
 * Closing a ticket or opening it again takes the answer in the box along. Not when that is a note, because the reporter
 * would read it, and not when it is on its way as a reply: then the dialog has words of its own. Those come first when
 * they are on their way, or when they did not arrive.
 */
export function formFor<F extends Unsent>(step: Step, mode: Mode | null, box: F, own: F): F {
  if (mode === "note" || own.phase || hasFailed(own, step)) return own;
  if (box.phase) return box.draft.step === step ? box : own;
  return isEmpty(box) && !isEmpty(own) ? own : box;
}

const ids = (files: { id: string }[]) => files.map((f) => f.id).join();
const isSame = ({ body, attachments }: Draft) => (m: Message) => m.body === body.trim() && ids(m.attachments) === ids(attachments);
/** Whether these words are in the conversation. */
export const isIn = ({ messages }: Pick<Ticket, "messages">, draft: Draft, me: number) => messages.filter((m) => m.kind !== "note" && m.author?.id === me).some(isSame(draft));
const DONE = { close: "closed", reopen: "reopened" } as const;
/** Whether it did arrive, and only the answer got lost: what I wrote or did stands there since Send was pressed. */
export function hasArrived(ticket: Pick<Ticket, "messages">, draft: Draft, me: number) {
  const { mode, step, after } = draft;
  const mine = ticket.messages.filter((m) => m.id > after && m.author?.id === me);
  if (!step) return mine.filter((m) => m.kind === mode).some(isSame(draft));
  return mine.some((m) => m.event?.type === DONE[step]) && isIn(ticket, draft, me);
}
/** Whether this question is in: whoever was asked is on the list, and the words are a note. */
export const isAsked = ({ helpers, messages }: Pick<Ticket, "helpers" | "messages">, { userId, body }: typeof HELP, me: number) =>
  helpers.some((h) => h.id === userId) && (!body.trim() || messages.some((m) => m.kind === "note" && m.author?.id === me && m.body === body.trim()));

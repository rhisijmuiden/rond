import type { Message } from "../contract";

/** The line "New" in a conversation, above what came in while the page was open. */
export interface Mark {
  /** What came after this message is new. */
  after: number;
  /** When the line came there. */
  since: number;
  /** Where a new message begins: above or below the window, or "seen" once that has been in view. Not in here: not known yet. */
  places: ReadonlyMap<number, "above" | "below" | "seen">;
}

export const lastOf = (messages: Message[]) => messages.at(-1)?.id ?? 0;

/** What others wrote after this message. */
export const newIn = (messages: Message[], after: number, me: number) => messages.filter((message) => message.id > after && message.kind !== "event" && message.author?.id !== me);

/** Where the line goes when something comes in after `last`: to the first message that was not in view yet. It stays where it is as long as nobody wrote or did anything here. */
export function moveMark(mark: Mark, messages: Message[], last: number, me: number, usedAt: number, now = Date.now()): Mark {
  const came = messages.filter((message) => message.id > last && message.kind !== "event");
  const answered = came.some((message) => message.author?.id === me);
  if (came.length === 0 || (!answered && usedAt <= mark.since)) return mark;
  const unseen = newIn(messages, mark.after, me).find((message) => mark.places.get(message.id) !== "seen");
  return { ...mark, after: unseen ? unseen.id - 1 : lastOf(messages), since: now };
}

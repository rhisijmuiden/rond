import type { Message } from "../contract";

/** Which sentence under `ticket.events` tells what happened. */
export function sentenceOf({ author, event }: Pick<Message, "author" | "event">): string {
  const { type, person, status, urgent } = event!;
  if (type === "status") return status === "waiting" ? "nowWaiting" : "nowBusy";
  if (type === "urgent") return urgent ? "urgent" : "notUrgent";
  if (type !== "released") return type;
  // Rond does this itself when someone loses their role, and a lead can do it with the work of somebody else.
  if (!author) return person ? "freed" : "free";
  return person?.id === author.id ? "gaveBack" : "released";
}

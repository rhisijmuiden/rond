// Which ticket does a mail belong to, and who may read it? Only decides; that the sender is really that colleague was
// checked before.

/** Who mails, as Rond knows them. `id` null: no account yet. */
export interface Sender {
  id: number | null;
  staff: boolean;
  address: string;
}
export interface TicketToAnswer {
  id: number;
  title: string;
  reporterId: number | null;
  reporterAddress: string | null;
}
/** What Rond knows of earlier mail. */
export interface Known {
  /** A mail that Rond sent, by its id, and what its line on top told a colleague about who reads the answer. null: it went to the reporter. */
  sent(id: string): { ticketId: number; answer: "reply" | "note" | null } | undefined;
  /** A mail that Rond took in. */
  received(id: string): { ticketId: number } | undefined;
  /** Whether this has the form of an id that Rond makes. */
  ours(id: string): boolean;
  ticket(id: number): TicketToAnswer | undefined;
  /** The addresses of the mailbox. */
  mailbox: string[];
}
export interface MailToPlace {
  subject: string;
  headers: { name: string; value: string }[];
  /** All addresses in To and Cc. */
  to: string[];
  /** Our line was in it, so it answers a mail of Rond. */
  line: boolean;
  /** Who that line said would read the answer. */
  says?: "reply" | "note";
}
export type Place = { to: "new" } | { to: "wait"; why: "whichReport" | "notInReport" | "forwardedNote"; ticketId?: number } | { to: "ticket"; ticketId: number; as: "reply" | "note"; hasIt?: true };

const PREFIX = /^\s*(?:(?:re|aw|antw|antwoord|antwort|sv|vs|r|ref|res|odp|ynt|fw|fwd|doorst|wg|tr|vb|rv|enc|pd|i|w(?=\.))\.?\s?(?:\[\d{1,3}\])?\s?:|\[(?:extern|external|ext|spam|sec=[^\]]{1,30})\]:?|(?:extern|external)\s?:)\s*/i;
const FORWARD = /^\s*(?:(?:re|aw|antw|antwoord|sv)\.?\s?:\s*|\[[a-z ]{2,12}\]\s*)*(?:fw|fwd|doorst|wg|w(?=\.))\.?\s?:/i;

export const isForward = (subject: string) => FORWARD.test(subject);
/** "RE: [EXTERN] FW: Storing" -> "Storing". Also for the title of a new ticket. */
export function plainSubject(subject: string) {
  let s = subject.replace(/\s+/g, " ").trim();
  for (let n = 0; n < 20 && PREFIX.test(s); n++) s = s.replace(PREFIX, "");
  return s;
}
export const numbers = (subject: string) => [...new Set([...subject.matchAll(/\[#(\d{1,9})\]/g)].map((m) => Number(m[1])))];

/** All ids in In-Reply-To and References, the nearest first. Never split on spaces: some programs use commas or nothing. */
export function ids(headers: { name: string; value: string }[]) {
  const of = (name: string) => headers.filter((h) => h.name.toLowerCase() === name).flatMap((h) => h.value.slice(0, 20_000).match(/<[^<>\s]{1,400}>/g) ?? []);
  return [...new Set([...of("in-reply-to"), ...of("references").reverse()])].slice(0, 100);
}

/** An address to compare with. Only plain letters, looked at before they become small ones: other alphabets have letters that turn into ours. */
export const plainAddress = (address: string | null | undefined) => (/^[!-?A-~]+@[!-?A-~]+$/.test(address ?? "") ? address!.toLowerCase() : null);

export const letters = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
/** To compare a subject with a title. A title can begin with "Enc:" or "Ref:" itself, so on both sides. */
const bare = (subject: string) => letters(plainSubject(subject));
/** Whether a mail with this subject can be about the ticket with this title. */
export const isAbout = (subject: string, title: string) => bare(subject).includes(bare(title));

export function place(mail: MailToPlace, sender: Sender, known: Known): Place {
  const subject = plainSubject(mail.subject);
  const nrs = numbers(subject);
  const all = ids(mail.headers);
  const nearest = all.find((id) => known.sent(id) || known.received(id)); // of the ones that we know
  const sent = nearest && known.sent(nearest);
  const hit = sent || (nearest && known.received(nearest));
  let ticket: TicketToAnswer | undefined;
  if (hit) {
    ticket = known.ticket(hit.ticketId);
    if (!ticket) return { to: "wait", why: "whichReport" };
    if (nrs.length && !nrs.includes(ticket.id)) return { to: "wait", why: "whichReport", ticketId: ticket.id };
    // The subject was made into something else: he starts something new by answering an old mail.
    // (A subject of one or two letters says nothing: such a ticket got its first line as its title.)
    if (!nrs.length && letters(subject).length > 2 && !isAbout(subject, ticket.title)) return { to: "new" };
  } else {
    // Other helpdesks also put "[#123]" in their subjects, so our title has to stand behind it, or nothing at all.
    ticket = nrs.map((n) => known.ticket(n)).find((t) => t && ["", bare(t.title)].includes(bare(subject.replace(`[#${t.id}]`, ""))));
    // It does answer a mail of Rond: that ticket is gone, or this is another Rond, with other tickets under these numbers.
    if (!ticket) return nrs.length && (mail.line || all.some((id) => known.ours(id))) ? { to: "wait", why: "whichReport" } : { to: "new" };
  }

  // Both are empty when the account of the reporter was deleted and this colleague has none yet. That is not the same person.
  const reporter = sender.id !== null && ticket.reporterId === sender.id;
  if (!sender.staff && !reporter) return { to: "wait", why: "notInReport", ticketId: ticket.id };
  const own = [sender.address, ...known.mailbox].map(plainAddress);
  const others = mail.to.map(plainAddress).filter((one) => one === null || !own.includes(one));
  /** The reporter got this mail as well. */
  const hasIt = others.some((one) => one !== null && one === plainAddress(ticket.reporterAddress));
  const as = whoReads();
  return as ? { to: "ticket", ticketId: ticket.id, as, ...(hasIt && { hasIt }) } : { to: "wait", why: "forwardedNote", ticketId: ticket.id };

  /** What the mail said that he answers is what happens. In doubt a note: that can be told later, a reply cannot be called back. */
  function whoReads() {
    if ((sent && sent.answer === "note") || mail.says === "note") return sender.staff ? "note" : undefined;
    if (reporter || hasIt) return "reply";
    // Only when the mail right above his words told him so. When that is one of a colleague, or when this goes to others as well or
    // passes something on, then colleagues are talking to each other.
    const told = all.length ? all[0] === nearest && sent && sent.answer : mail.says;
    return told === "reply" && !others.length && !isForward(mail.subject) ? "reply" : "note";
  }
}

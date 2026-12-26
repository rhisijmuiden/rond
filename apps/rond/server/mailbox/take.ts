// What becomes of a mail: the table of the chapter "Mailbox" in docs/api-contract.md, from line 2 on. Only decides.
import type { GraphMessage } from "@rond/platform";
import { judge } from "./judge.js";
import { links } from "./links.js";
import { ids, isForward, numbers, place, plainAddress, plainSubject, type Known, type Sender } from "./place.js";
import { newWords } from "./words.js";

const MOST_READ = 200_000;
const DETAIL_LINES = 20;
const DETAIL_LENGTH = 300;

/** Why a mail waits for an administrator. */
export type CheckReason = "unsure" | "unknown" | "notForUs" | "whichReport" | "notInReport" | "forwardedNote" | "tooMany" | "empty" | "unreadable" | "bounce";
export type Outcome =
  | { to: "quiet"; reason: "own" | "again" | "automatic" | "outside" | "bounce"; ticketId?: number; bounced?: number }
  | { to: "check"; reason: CheckReason; ticketId?: number; text?: string; detail?: string }
  | { to: "later" } // the mail that it answers goes first
  | { to: "new"; from: Sender; text: string; cut: boolean; whole: string }
  | { to: "ticket"; from: Sender & { id: number }; ticketId: number; as: "reply" | "note"; hasIt?: true; text: string; cut: boolean; whole: string };

/** What `decide` asks Rond. */
export interface World extends Known {
  /** The own domains, and the addresses and the name that Rond sends from. */
  domains: string[];
  names: string[];
  /** A mail that Rond sent, as in `sent`, and who got it. */
  sent(id: string): { ticketId: number; userId: number; answer: "reply" | "note" | null } | undefined;
  /** The ticket of an earlier copy of this mail. */
  twin(mail: GraphMessage): number | undefined;
  /** Whether an older mail with this id did not work yet, and will be tried again. */
  comesFirst(id: string): boolean;
  /** null: Rond cannot tell whose address it is. */
  person(address: string): Sender | null;
}

/** Graph writes "String 0x1a" when it is asked for "String 0x001A": compare the number. */
const property = (mail: GraphMessage, tag: number) => mail.singleValueExtendedProperties?.find((p) => Number(p.id.split(" ")[1]) === tag)?.value;
/** The header lines. In-Reply-To and References are also properties of their own: Exchange can have taken the lines. */
const headersOf = (mail: GraphMessage) =>
  [...(mail.internetMessageHeaders ?? []), { name: "In-Reply-To", value: property(mail, 0x1042) }, { name: "References", value: property(mail, 0x1039) }].map(({ name, value }) => ({ name: name ?? "", value: value ?? "" }));

/** Plain text or nothing: HTML that comes in spite of the question is never shown. */
export const textOf = (mail: GraphMessage) => (mail.body?.contentType === "text" ? links((mail.body.content ?? "").slice(0, MOST_READ)) : undefined);

/** The lines that judge.ts looks at, to show why it doubts. */
const JUDGED = /^(auto-submitted|precedence|list-id|resent-.*|return-path|received-spf|authentication-results|x-ms-mail-application|x-ms-exchange-(message-is-ndr|inbox-rules-loop|generated-message-source|forwardingloop|authentication-results|organization-(autoforwarded|authas|messagedirectionality)|crosstenant-(fromentityheader|originalattributedtenantconnectingip)))$/i;
const detailOf = (mail: GraphMessage) =>
  (mail.internetMessageHeaders ?? [])
    .filter((h) => JUDGED.test(h.name ?? ""))
    .slice(0, DETAIL_LINES)
    .map((h) => `${h.name}: ${h.value ?? ""}`.replace(/[\s\p{Cc}\p{Bidi_Control}]+/gu, " ").slice(0, DETAIL_LENGTH))
    .join("\n");

/** Without what a mail program put below an answer. `opens`: as far as Rond knows it answers nothing. `files`: as in `decide`. */
export function wordsOf(mail: GraphMessage | null, text: string, subject: string, world: World, files: number, opens = false) {
  const answersTo = mail && ids(headersOf(mail))[0];
  return newWords(text, { opens: opens || isForward(subject), ours: [...world.names, ...numbers(subject).map((n) => `[#${n}]`)], direct: !answersTo || !!world.sent(answersTo), files });
}

/** `files`: how many somebody sent along. An answer or a new mail can be only that. */
export function decide(mail: GraphMessage, world: World, files: number): Outcome {
  if (mail.internetMessageId && world.sent(mail.internetMessageId)) return { to: "quiet", reason: "own" };

  const messageClass = property(mail, 0x001a);
  const headers = headersOf(mail);
  const values = (name: string) => headers.filter((h) => h.name.toLowerCase() === name).map((h) => h.value.trim());
  const answersTo = ids(headers);
  const isBounce = messageClass ? /^REPORT\.IPM\.Note\.NDR$/i.test(messageClass) : values("x-ms-exchange-message-is-ndr").length > 0;
  if (isBounce && values("x-ms-exchange-organization-authas").join() === "Internal") {
    const bounced = answersTo.map((id) => world.sent(id)).find(Boolean);
    if (bounced) return { to: "quiet", reason: "bounce", bounced: bounced.userId };
    if (answersTo.some((id) => world.ours(id))) return { to: "check", reason: "bounce" };
    return { to: "quiet", reason: "automatic" }; // somebody else sent that one with our address on it
  }

  const twin = world.twin(mail);
  if (twin !== undefined) return { to: "quiet", reason: "again", ticketId: twin };

  const text = textOf(mail);
  const verdict = judge(mail, messageClass, world.domains, world.mailbox);
  if ("why" in verdict) {
    if (verdict.why === "automatic" || verdict.why === "outside") return { to: "quiet", reason: verdict.why };
    return { to: "check", reason: verdict.why, text, detail: verdict.why === "unsure" ? detailOf(mail) : undefined };
  }
  const from = world.person(verdict.address);
  if (!from) return { to: "check", reason: "unknown", text };
  if (text === undefined) return { to: "check", reason: "unreadable" };
  if (answersTo.some((id) => world.comesFirst(id))) return { to: "later" };

  const subject = mail.subject ?? "";
  const answers = answersTo.some((id) => world.sent(id) || world.received(id) || world.ours(id));
  const words = wordsOf(mail, text, subject, world, files, !answers);
  // What stayed out can be a mail that Rond has already.
  const cut = !!words.cut && !(answersTo[0] && world.received(answersTo[0]));
  const to = [...(mail.toRecipients ?? []), ...(mail.ccRecipients ?? [])].map((one) => one.emailAddress?.address ?? "");
  const at = place({ subject, headers, to, line: words.line, says: words.says }, from, world);
  if (at.to === "wait") return { to: "check", reason: at.why, ticketId: at.ticketId, text };
  if (at.to === "new") return words.text || files || plainSubject(subject) ? { to: "new", from, text: words.text, cut, whole: text } : { to: "check", reason: "empty", text };
  // An empty answer, or it was typed between our lines.
  if (!words.text && !files) return { to: "check", reason: "empty", ticketId: at.ticketId, text };
  return { ...at, from: from as Sender & { id: number }, text: words.text, cut, whole: text };
}

/** Our own Exchange, that writes its bounces from MicrosoftExchange329e...@example.onmicrosoft.com. */
export const isExchange = (address: string) => /^microsoftexchange/i.test(address);
/**
 * Whether a mail is finished as soon as it is in the list: somebody outside sent it. Without an @ it can be how Exchange calls a
 * colleague inside (/O=EXCHANGELABS/OU=...).
 */
export function isStranger(address: string | null, domains: string[]) {
  if (!address?.includes("@") || isExchange(address)) return false;
  const domain = address.slice(address.lastIndexOf("@") + 1);
  return !(/^[!-~]+$/.test(domain) && domains.includes(domain.toLowerCase())); // ASCII only, tested before toLowerCase()
}

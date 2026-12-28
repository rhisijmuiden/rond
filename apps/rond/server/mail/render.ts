import { isStaff, parseRoles, type Db } from "@rond/platform";
import { candidates, goesTo, mailAddress, peopleById } from "../people.js";
import { maySee } from "../ticket-rules.js";
import { lineFor } from "../mailbox/words.js";
import { categoryNames, findTicket, helperIds, type StoredEvent, type StoredMail } from "../ticket-view.js";
import { softwareNames } from "../software/names.js";
import { mailHtml, type MailParts } from "./layout.js";
import en from "./texts/en.json";
import nl from "./texts/nl.json";

/** Which mail it is: each has its texts. To whom and when: see the table under "Mail" in docs/api-contract.md. */
export type MailKind = { [K in keyof typeof en]: (typeof en)[K] extends { heading: string } ? K : never }[keyof typeof en];

const TEXTS = { en, nl };
/** These also say which software it is about. */
const FOR_WHO_GETS_IT: MailKind[] = ["new", "moved", "returned", "assigned", "help"];
/** These come with the report itself when there is no message to show. */
const SHOWS_REPORT: MailKind[] = ["received", "takenIn", ...FOR_WHO_GETS_IT];
/**
 * Who reads it when a colleague answers this mail. A reply is for the reporter, and nobody can take that back. So what is
 * not about the words of the reporter is a note.
 */
const ANSWER: Record<MailKind, "reply" | "note"> = {
  received: "reply",
  takenIn: "reply",
  taken: "reply",
  reply: "reply",
  question: "reply",
  closed: "reply",
  new: "reply",
  answer: "reply",
  reopened: "reply",
  closedByReporter: "reply",
  moved: "note",
  returned: "note",
  assigned: "note",
  help: "note",
  passedOn: "note",
  takenOver: "note",
  madeFree: "note",
  closedByColleague: "note",
  note: "note",
};
/** By mail a report can be longer than this, and it goes to many people. */
const MOST_QUOTE = 5000;
/** Without half an emoji at the end: that is no text, and a mail server can refuse it. */
const start = (text: string, most: number) => text.slice(0, most).replace(/[\uD800-\uDBFF]$/, "");

export const plainText = (p: MailParts) =>
  [p.line, p.heading, ...p.paragraphs, p.quote?.replace(/^/gm, "> "), p.more, p.button && `${p.button.label}: ${p.button.url}`, `--\n${p.footer}`].filter(Boolean).join("\n\n") + "\n";

/**
 * Makes a mail in the language of the reader, or null when there is nothing (left) to send to this person. `mailbox`: the
 * one that people mail to, and whether Rond reads it now. Without that, every mail says that nobody reads the answers.
 */
export function renderMail(db: Db, kind: MailKind, ids: { userId: number; ticketId: number; messageId: number | null }, publicUrl: string | null, mailbox: { address: string; reads: boolean }) {
  const user = db.prepare("SELECT username, email, language, roles FROM users WHERE id = ?").get(ids.userId) as { username: string; email: string | null; language: string; roles: string } | undefined;
  const ticket = findTicket(db, ids.ticketId);
  const message = db.prepare("SELECT author_id, body, event, internal, created_at FROM ticket_messages WHERE id = ?").get(ids.messageId) as
    | { author_id: number | null; body: string; event: string | null; internal: number; created_at: string }
    | undefined;
  const to = user && mailAddress(user);
  if (!to || !ticket) return null;
  // Mail can wait for hours, and somebody can have lost their role in the meantime.
  const reader = { id: ids.userId, roles: parseRoles(user.roles) };
  if (!maySee(ticket, reader) || (message?.internal && !isStaff(reader))) return null;

  const done = ticket.status === "done";
  /** Nobody has it, although a colleague can be helping. */
  const free = ticket.assigneeId === null && !done;
  const worksOnIt = [ticket.assigneeId, ...helperIds(db, ticket.id)].includes(reader.id);
  // Or somebody else took it, or it is done. Then this would be about something that is no longer so.
  const past: Partial<Record<MailKind, boolean>> = {
    new: !free,
    moved: !free,
    returned: !free,
    assigned: ticket.assigneeId !== reader.id || done,
    help: !worksOnIt || done,
    taken: done,
  };
  if (past[kind]) return null;

  const language = user.language === "nl" ? "nl" : "en";
  const texts = TEXTS[language];
  const authorId = message ? message.author_id : ticket.reporterId;
  const event = message?.event ? (JSON.parse(message.event) as StoredEvent) : null;
  const byMail = ticket.mail ? (JSON.parse(ticket.mail) as StoredMail) : null;
  const actorId = kind === "takenIn" ? byMail?.takenInBy : authorId;
  const person = peopleById(db, [actorId, event?.personId]);
  const values: Record<string, string> = {
    number: String(ticket.id),
    mailbox: mailbox.address,
    address: to,
    actor: person(actorId)?.name ?? texts.someone,
    person: person(event?.personId ?? authorId)?.name ?? texts.someone,
    category: categoryNames(db).get(event?.categoryId ?? ticket.categoryId)![language],
  };
  const fill = (text: string) => text.replace(/\{\{(\w+)\}\}/g, (_, key: string) => values[key] ?? "");

  // While nobody has it, an answer also goes to who can take it. They do not work on it, and everybody has to hear that it is free.
  const answered = kind === "answer" || kind === "reopened";
  // Or it is new here, and only comes to them because whoever gets this category reported it.
  const thisOnce = (kind === "new" || kind === "moved") && !goesTo(db)(event?.categoryId ?? ticket.categoryId).some((p) => p.id === reader.id);
  const reason = thisOnce || (answered && !worksOnIt) ? "returned" : kind === "returned" && worksOnIt ? "note" : kind;
  const canTakeIt = answered && free && candidates(db, ticket.categoryId, [authorId]).includes(reader.id);
  // Or this can be the answer to them.
  const wrote =
    (kind === "answer" || kind === "note") && !worksOnIt && !canTakeIt && !!db.prepare("SELECT 1 FROM ticket_messages WHERE ticket_id = ? AND author_id = ? AND kind != 'event' AND id < ?").get(ticket.id, reader.id, ids.messageId);

  const { reads } = mailbox;
  // It can also be a colleague who opened it again.
  const readBy = kind === "reopened" && authorId !== ticket.reporterId ? "note" : ANSWER[kind];
  // What the reporter answers is always for whoever works on it. That needs no words, unless he is a colleague too and this is about a note.
  const answer = readBy === "reply" && (!reads || reader.id === ticket.reporterId) ? null : readBy;

  const heading = fill(texts[kind].heading);
  // "Can you take it?" is a question, and nobody takes it by answering.
  const askToTake = reads ? ` ${texts.takeInRond}` : "";
  const text = fill(kind === "closed" && reads ? texts.closedText : texts[kind].text) + (["new", "moved", "returned"].includes(kind) ? askToTake : "");
  const paragraphs = [text];
  const software = FOR_WHO_GETS_IT.includes(kind) && softwareNames(db)(ticket.softwareId);
  if (software) paragraphs.unshift(texts.software.replace("{{software}}", () => software.name));
  if (answered && free) paragraphs.unshift(texts.returned.text + askToTake);
  if (kind === "answer" && done && reads) paragraphs.unshift(texts.answerOnClosed);
  if (kind === "received" || kind === "takenIn") {
    const left = byMail?.leftOut?.map((file) => file.name) ?? [];
    const named = left.filter(Boolean);
    if (named.length > 0) paragraphs.push(texts.stays.files.replace("{{files}}", () => named.join(", ")));
    if (left.includes("")) paragraphs.push(texts.stays.unknown);
    if (byMail?.cut) paragraphs.push(texts.stays.text);
    if (reads) paragraphs.push(texts.addMore);
    paragraphs.push(texts.thisIsIt);
  }

  const said = message?.body || (SHOWS_REPORT.includes(kind) ? ticket.body : undefined);
  const quote = said && start(said, MOST_QUOTE);
  const count = (what: string) => (db.prepare(`SELECT COUNT(*) AS n FROM attachments WHERE ticket_id = ? AND message_id IS ? AND type ${what} 'file'`).get(ticket.id, message?.body ? ids.messageId : null) as { n: number }).n;
  const [pictures, files] = quote ? [count("!="), count("=")] : [0, 0];
  const more = [
    quote !== said && texts.rest,
    pictures > 0 && texts[pictures === 1 ? "picture" : "pictures"].replace("{{count}}", String(pictures)),
    files > 0 && texts[files === 1 ? "file" : "files"].replace("{{count}}", String(files)),
  ].filter(Boolean);
  // Some programs put the line for the inbox in the text of an answer. The words of a note may not go to the reporter like that.
  const shown = message?.internal && reads ? text : (quote ?? text);
  // The mail that says that it is done tells by itself what an answer does.
  const answering = reads ? [kind !== "closed" && texts.youCanAnswer, answer === "reply" && texts.withOthers] : [texts.footer];
  const parts: MailParts = {
    language,
    line: reads ? lineFor(language, answer ?? undefined) : undefined,
    preview: `${heading}. ${start(shown.replace(/\s+/g, " "), 120)}`,
    heading,
    paragraphs,
    quote,
    more: more.join(" ") || undefined,
    button: publicUrl ? { label: texts.open, url: `${publicUrl}/tickets/${ticket.id}` } : undefined,
    footer: fill([wrote ? texts.wrote : texts[reason].why, ...answering].filter(Boolean).join(" ")),
  };
  // The moment it happened, also when the mail goes out later.
  const date = new Date(message?.created_at ?? ticket.createdAt);
  // It answers the mail of this person, so a mail program puts them together. That id comes from outside, so only when it looks like one.
  const theirs = kind === "received" && (db.prepare("SELECT message_id AS id FROM mail_in WHERE ticket_id = ? AND state = 'ticket'").get(ticket.id) as { id: string | null } | undefined)?.id;
  const answers = theirs && /^<[^<>\s]{1,400}>$/.test(theirs) ? { inReplyTo: theirs, references: theirs } : {};
  return {
    message: { to, date, subject: `[#${ticket.id}] ${ticket.title}`, text: plainText(parts), html: mailHtml(parts), ...answers, ...(reads ? { replyTo: mailbox.address } : {}) },
    /** Who reads an answer of a colleague to this. */
    answer,
  };
}

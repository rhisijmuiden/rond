import { isStaff, parseRoles, type Db } from "@rond/platform";
import { candidates, goesTo, mailAddress, peopleById } from "../people.js";
import { maySee } from "../ticket-rules.js";
import { categoryNames, findTicket, helperIds, type StoredEvent } from "../ticket-view.js";
import { mailHtml, type MailParts } from "./layout.js";
import en from "./texts/en.json";
import nl from "./texts/nl.json";

/** Which mail it is: each has its texts. To whom and when: see the table under "Mail" in docs/api-contract.md. */
export type MailKind = { [K in keyof typeof en]: (typeof en)[K] extends { heading: string } ? K : never }[keyof typeof en];

const TEXTS = { en, nl };
/** These come with the report itself when there is no message to show. */
const SHOWS_REPORT: MailKind[] = ["new", "moved", "returned", "assigned", "help"];

const plainText = (p: MailParts) =>
  [p.heading, ...p.paragraphs, p.quote?.replace(/^/gm, "> "), p.pictures, p.button && `${p.button.label}: ${p.button.url}`, `--\n${p.footer}`].filter(Boolean).join("\n\n") + "\n";

/** Makes a mail in the language of the reader, or null when there is nothing (left) to send to this person. */
export function renderMail(db: Db, kind: MailKind, ids: { userId: number; ticketId: number; messageId: number | null }, publicUrl: string | null) {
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
  const person = peopleById(db, [authorId, event?.personId]);
  const values: Record<string, string> = {
    actor: person(authorId)?.name ?? texts.someone,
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

  const heading = fill(texts[kind].heading);
  const text = fill(texts[kind].text);
  const quote = message?.body || (SHOWS_REPORT.includes(kind) ? ticket.body : undefined);
  const { n } = db.prepare("SELECT COUNT(*) AS n FROM attachments WHERE ticket_id = ? AND message_id IS ?").get(ticket.id, message?.body ? ids.messageId : null) as { n: number };
  const parts: MailParts = {
    language,
    preview: `${heading}. ${(quote ?? text).replace(/\s+/g, " ").slice(0, 120)}`,
    heading,
    paragraphs: answered && free ? [texts.returned.text, text] : [text],
    quote,
    pictures: quote && n > 0 ? texts[n === 1 ? "picture" : "pictures"].replace("{{count}}", String(n)) : undefined,
    button: publicUrl ? { label: texts.open, url: `${publicUrl}/tickets/${ticket.id}` } : undefined,
    footer: `${wrote ? texts.wrote : texts[reason].why} ${texts.footer}`,
  };
  // The moment it happened, also when the mail goes out later.
  const date = new Date(message?.created_at ?? ticket.createdAt);
  return { to, date, subject: `[#${ticket.id}] ${ticket.title}`, text: plainText(parts), html: mailHtml(parts) };
}

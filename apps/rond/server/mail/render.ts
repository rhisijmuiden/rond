import { isStaff, parseRoles, type Db } from "@rond/platform";
import { mailAddress, peopleById } from "../people.js";
import { maySee } from "../ticket-rules.js";
import { categoryNames, findTicket, type StoredEvent } from "../ticket-view.js";
import { mailHtml, type MailParts } from "./layout.js";
import en from "./texts/en.json";
import nl from "./texts/nl.json";

/** Which mail it is. To whom and when: see the table under "Mail" in docs/api-contract.md. */
export type MailKind = "new" | "moved" | "returned" | "assigned" | "help" | "taken" | "reply" | "question" | "closed" | "answer" | "reopened" | "closedByReporter" | "note";

const TEXTS = { en, nl };
/** These come with the report itself when there is no message to show. */
const SHOWS_REPORT: MailKind[] = ["new", "moved", "returned", "assigned", "help"];

const plainText = (p: MailParts) =>
  [p.heading, ...p.paragraphs, p.quote?.replace(/^/gm, "> "), p.button && `${p.button.label}: ${p.button.url}`, `--\n${p.footer}`].filter(Boolean).join("\n\n") + "\n";

/** Makes a mail in the language of the reader, or null when there is nothing (left) to send to this person. */
export function renderMail(db: Db, kind: MailKind, ids: { userId: number; ticketId: number; messageId: number | null }, publicUrl: string | null) {
  const user = db.prepare("SELECT username, email, language, roles FROM users WHERE id = ?").get(ids.userId) as { username: string; email: string | null; language: string; roles: string } | undefined;
  const ticket = findTicket(db, ids.ticketId);
  const message = db.prepare("SELECT author_id, body, event, internal FROM ticket_messages WHERE id = ?").get(ids.messageId) as
    | { author_id: number | null; body: string; event: string | null; internal: number }
    | undefined;
  const to = user && mailAddress(user);
  if (!to || !ticket) return null;
  // Mail can wait for hours, and somebody can have lost their role in the meantime.
  const reader = { id: ids.userId, roles: parseRoles(user.roles) };
  if (!maySee(ticket, reader) || (message?.internal && !isStaff(reader))) return null;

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

  const heading = fill(texts[kind].heading);
  const text = fill(texts[kind].text);
  const quote = message?.body || (SHOWS_REPORT.includes(kind) ? ticket.body : undefined);
  const parts: MailParts = {
    language,
    preview: `${heading}. ${(quote ?? text).replace(/\s+/g, " ").slice(0, 120)}`,
    heading,
    paragraphs: [text],
    quote,
    button: publicUrl ? { label: texts.open, url: `${publicUrl}/tickets/${ticket.id}` } : undefined,
    footer: `${texts[kind].why} ${texts.footer}`,
  };
  return { to, subject: `[#${ticket.id}] ${ticket.title}`, text: plainText(parts), html: mailHtml(parts) };
}

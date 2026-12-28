import { parseRoles, type Db, type MailMessage, type Role } from "@rond/platform";
import { mailAddress } from "../people.js";
import { mailHtml, type MailParts } from "./layout.js";
import { plainText } from "./render.js";
import en from "./texts/en.json";
import nl from "./texts/nl.json";

/** What every mail shares that waits a while and is made when it goes: about a project, an idea or a plan. */

const TEXTS = { en, nl };

export interface LaterMail {
  message: MailMessage;
  /** Nobody reads an answer to it as a reply or a note. */
  answer: null;
}
interface Reader {
  id: number;
  roles: Role[];
  to: string;
  language: "en" | "nl";
}

/** Who gets it, as the account is now. null: there is no address. */
export function readerOf(db: Db, userId: number): Reader | null {
  const user = db.prepare("SELECT username, email, language, roles FROM users WHERE id = ?").get(userId) as { username: string; email: string | null; language: string; roles: string } | undefined;
  const to = user && mailAddress(user);
  return to ? { id: userId, roles: parseRoles(user.roles), to, language: user.language === "nl" ? "nl" : "en" } : null;
}

export const fillIn = (text: string, values: Record<string, string>) => text.replace(/\{\{(\w+)\}\}/g, (_, key: string) => values[key] ?? "");

/** `why`: why this person gets it. `at`: when it happened, so that every attempt has the same date. */
export function laterMail({ to, language }: Reader, at: string, url: string | null, { heading, paragraphs, quote, why }: Pick<MailParts, "heading" | "paragraphs" | "quote"> & { why: string }): LaterMail {
  const all = TEXTS[language];
  const parts: MailParts = {
    language,
    preview: `${heading}. ${paragraphs[0]}`,
    heading,
    paragraphs,
    quote,
    button: url ? { label: all.open, url } : undefined,
    // Also while Rond reads the mailbox: an answer to this never gets in by itself.
    footer: `${why} ${all.footer}`,
  };
  return { message: { to, date: new Date(at), subject: heading, text: plainText(parts), html: mailHtml(parts) }, answer: null };
}

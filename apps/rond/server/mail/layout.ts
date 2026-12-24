export interface MailParts {
  language: "en" | "nl";
  /** The line an inbox shows after the subject. */
  preview: string;
  heading: string;
  paragraphs: string[];
  /** What someone wrote; line breaks are kept. */
  quote?: string;
  button?: { label: string; url: string };
  /** Small text at the bottom: why you get this mail. */
  footer: string;
}

const escape = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The HTML version of a mail. Everything in `parts` is plain text and gets escaped here. */
export function mailHtml(parts: MailParts): string {
  const p = (text: string) => `<p>${escape(text).replace(/\n/g, "<br>")}</p>`;
  return [
    `<!doctype html><html lang="${parts.language}"><meta charset="utf-8"><title>${escape(parts.heading)}</title><body>`,
    `<h1>${escape(parts.heading)}</h1>`,
    ...parts.paragraphs.map(p),
    parts.quote ? `<blockquote>${p(parts.quote)}</blockquote>` : "",
    parts.button ? `<p><a href="${escape(parts.button.url)}">${escape(parts.button.label)}</a></p>` : "",
    `<hr>${p(parts.footer)}</body></html>`,
  ].join("");
}

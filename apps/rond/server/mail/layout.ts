import { brandTokens, type BrandColor, type BrandTokens } from "../../../../branding/brand.mjs";

export interface MailParts {
  language: "en" | "nl";
  /** All the way on top: where people type their answer, while Rond reads it. */
  line?: string;
  /** The line an inbox shows after the subject. */
  preview: string;
  heading: string;
  paragraphs: string[];
  /** What someone wrote; line breaks are kept. */
  quote?: string;
  /** What belongs to it and is not in the mail, such as pictures. */
  more?: string;
  button?: { label: string; url: string };
  /** Small text at the bottom: why you get this mail. */
  footer: string;
}

/** JSON that build-server.mjs fills in: an installed Rond has no branding folder. */
declare const __ROND_BRAND__: string | undefined;
const brand: BrandTokens = typeof __ROND_BRAND__ === "string" ? JSON.parse(__ROND_BRAND__) : brandTokens();

/**
 * Which colours each part of a mail has: background, text and border. They are in the mail twice: inline for every mail
 * program, and in a style sheet for programs with a dark theme.
 */
type Part = "page" | "top" | "card" | "quote" | "button" | "small";
const PARTS: Record<Part, [background: BrandColor, text?: BrandColor, border?: BrandColor]> = {
  page: ["bg"],
  top: ["ink", "sidebar-text"],
  card: ["surface", "text", "border"],
  quote: ["surface-2", "text"],
  button: ["primary"],
  small: ["bg", "text-muted"],
};
const colors = (part: Part, theme: "light" | "dark", end = ";") => {
  const [background, text, border] = PARTS[part].map((color) => color && brand[theme][color]);
  return [`background-color:${background}`, text && `color:${text}`, border && `border-color:${border}`].filter(Boolean).map((rule) => rule + end).join("");
};
const darkRules = (inside = "") => (Object.keys(PARTS) as Part[]).map((part) => `${inside}.${part}{${colors(part, "dark", "!important;")}}`).join("");

/** `[data-ogsb]` is how Outlook on the web and on a phone marks its dark theme. In a sheet of its own: Gmail skips a sheet with something it does not know. */
const HEAD = [
  '<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">',
  '<meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark">',
  `<style>:root{color-scheme:light dark}@media (max-width:480px){.space{padding-left:20px!important;padding-right:20px!important}}@media (prefers-color-scheme:dark){${darkRules()}}</style>`,
  `<style>${darkRules("[data-ogsb] ")}</style>`,
].join("");

const FONT = "font-family:Inter,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;";
const TABLE = 'role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"';
/** Keeps the rest of the mail out of the line that an inbox shows. */
const FILLER = "&#847;&zwnj;&nbsp;".repeat(60);

const escape = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const lines = (text: string) => escape(text).replace(/\r?\n/g, "<br>");
const cell = (part: Part, style: string, content: string) => `<tr><td class="${part} space" bgcolor="${brand.light[PARTS[part][0]]}" style="${FONT}${colors(part, "light")}word-wrap:break-word;${style}">${content}</td></tr>`;

/**
 * The HTML version of a mail. Everything in `parts` is plain text and gets escaped here. Built from tables with inline
 * styles, because that is what Outlook for Windows understands; pictures and fonts from elsewhere are blocked in most
 * programs, so there are none.
 */
export function mailHtml({ language, line, preview, heading, paragraphs, quote, more, button, footer }: MailParts): string {
  const wordmark = `<span role="img" aria-label="Rond" style="font-size:26px;line-height:32px;font-weight:800;letter-spacing:-1px;color:#ffffff">R<span style="color:${brand.light.accent}">o</span>nd</span>`;
  const content = [
    `<h1 style="${FONT}margin:0 0 12px;font-size:22px;line-height:28px;font-weight:700">${escape(heading)}</h1>`,
    ...paragraphs.map((text) => `<p style="margin:0 0 16px">${lines(text)}</p>`),
    quote && `<table ${TABLE} style="margin:0 0 16px;table-layout:fixed">${cell("quote", "border-radius:8px;padding:16px 18px;font-size:16px;line-height:24px", lines(quote))}</table>`,
    more && `<p style="margin:0 0 16px">${escape(more)}</p>`,
    button &&
      `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:8px 0 4px"><tr><td class="button" bgcolor="${brand.light.primary}" style="${colors("button", "light")}border-radius:8px;mso-padding-alt:13px 22px"><a href="${escape(button.url)}" style="${FONT}display:inline-block;padding:13px 22px;font-size:16px;line-height:20px;font-weight:600;color:#ffffff;text-decoration:none">${escape(button.label)}</a></td></tr></table>`,
  ];
  return [
    `<!doctype html><html lang="${language}"><head>${HEAD}<title>${escape(heading)}</title></head>`,
    `<body class="page" style="margin:0;padding:0;${colors("page", "light")}">`,
    `<div style="display:none;max-height:0;overflow:hidden;mso-hide:all">${escape(preview)}${FILLER}</div>`,
    `<table ${TABLE} class="page" bgcolor="${brand.light.bg}" style="${colors("page", "light")}"><tr><td align="center" lang="${language}" style="padding:24px 12px">`,
    '<!--[if mso]><table role="presentation" width="560" cellspacing="0" cellpadding="0" border="0"><tr><td><![endif]-->',
    `<table ${TABLE} style="max-width:560px;table-layout:fixed;text-align:left">`,
    // A program that shows an answer keeps the plain text of this, so it has to be in here too. And after the line for the inbox.
    ...(line ? [cell("small", "padding:0 28px 14px;font-size:13px;line-height:19px;text-align:center", escape(line))] : []),
    cell("top", "border-radius:12px 12px 0 0;padding:16px 28px;font-size:13px;line-height:32px", `${wordmark}&nbsp;&nbsp; ${escape(brand.name)}`),
    cell("card", "border-style:solid;border-width:0 1px 1px;border-radius:0 0 12px 12px;padding:28px 28px 24px;font-size:16px;line-height:24px", content.filter(Boolean).join("")),
    cell("small", "padding:18px 28px 0;font-size:13px;line-height:19px", lines(footer)),
    "</table>",
    "<!--[if mso]></td></tr></table><![endif]-->",
    "</td></tr></table></body></html>",
  ].join("");
}

// The words of a mail: which ones are new in an answer, and which title and text a ticket or message gets. Every pattern
// looks at one line, or at up to four lines joined by a space, so a strange mail cannot keep the server busy.
import { oneLine } from "@rond/platform";
import { clean } from "../input.js";
import en from "../mail/texts/en.json";
import nl from "../mail/texts/nl.json";
import { letters, plainSubject } from "./place.js";

const TEXTS = { en, nl };
export const MOST_TEXT = 20_000;
const MOST_TITLE = 120;

/**
 * The first line of every mail while Rond reads the mailbox. `answer` is who will read the answer; without it the mail goes to
 * the reporter. The name in front is there because other helpdesks have the same sentence, and people pass their mails on too.
 */
export const lineFor = (language: "en" | "nl", answer?: "reply" | "note") => {
  const { line } = TEXTS[language];
  return `-- ${answer ? `${line.type} ${line[answer]}` : line.type} --`;
};

// Always both languages: a mail can be passed on, and people change their language. A line that people have in their mailbox
// stays here for good, also when the text becomes another one.
const OURS = /^[\s>|*_#=\-\u2010-\u2015\u2022]*rond\s?:\s?(?:typ je antwoord boven deze regel|type your reply above this line)(?![\p{L}\p{N}])/iu;
const SAYS = { note: ["alleen rondmakers lezen het", "only fixers will read it"], reply: ["de melder krijgt het", "the reporter will get it"] };
/** Who our line said would read the answer. A program can have cut the line in two. */
function saidBy(line: string, next = "") {
  const said = letters(line + next);
  return (["note", "reply"] as const).find((answer) => SAYS[answer].some((text) => said.includes(letters(text))));
}

// "________________", "-----"
const RULE = /^[\s>*]*[_\-\u2010-\u2015=]{5,}\s*$/;
// "-----Original Message-----", "-------- Oorspronkelijk bericht --------", "Begin doorgestuurd bericht:"
const BANNER = /^[\s>*]*(?:[_\-\u2010-\u2015=]{2,}\s*(?:original message|original appointment|forwarded message|oorspronkelijk (?:e-?mail)?bericht|origineel bericht|doorgestuurd bericht)|begin (?:forwarded message|doorgestuurd bericht):?)[\s_\-\u2010-\u2015=:]*$/i;
const ANY_BANNER = /^[\s>*]*[_\-\u2010-\u2015=]{3,}\s*[^_\-\u2010-\u2015=]{3,60}[_\-\u2010-\u2015=]{3,}\s*$/;
// "From: x", "*Van:* x", "Onderwerp:<tab>x"
const FIELD = /^[\s>]*\*{0,2}(?:from|sent|date|to|cc|bcc|subject|reply-to|importance|priority|attachments|van|verzonden|datum|aan|onderwerp|beantwoorden|antwoord aan|urgentie|prioriteit|belang|bijlagen)\s?\*{0,2}\s?:\*{0,2}(?=\s|$)/i;
// "Word: value" in any language
const LABEL = /^[\s>]*\*{0,2}[^\s:<>@][^:<>@]{0,24}\s?:\*{0,2}(?=\s|$)/;
const WHEN = /\b\d{1,2}[:.h]\d{2}\b|\b(?:19|20)\d{2}\b|\b\d{1,2}[-/.]\s?\d{1,2}[-/.]\s?\d{2,4}\b/;
const ADDRESS = /[^\s<>@"']@[^\s<>@"']/;
const ONLY_ADDRESS = /^[\s>*]*<?[^\s<>@"'*][^\s<>@"']*@[^\s<>@"']+>?\s?:[\s*]*$/;
const WROTE = /(?:wrote|schreef|geschreven|verzond|schrieb|geschrieben|écrit|escribió|escreveu|scritto|skrev|napisał)/i;
const STARTS = /^[\s>*]*(?:op|on|am|le|el|em|il|den|dnia|w dniu|\d{1,4}[-/.]\d{1,2}|\d{1,2}\s)(?![\p{L}])/iu;
// What a phone or an app adds by itself: a whole line, only at the end, and only with the name of a device or an app in it.
const DEVICE = new RegExp(
  "^\\s*(?=.{0,80}(?:iphone|ipad|ios|android|galaxy|samsung|outlook|mail|mobiel|telefoon|smartphone|tablet|phone|mobile|windows|blackberry|huawei|xiaomi|oneplus|pixel|apparaat|device))(?:" +
    [
      "sent (?:from|with|via|using) .{1,60}",
      "(?:get|download) outlook for .{1,60}",
      "(?:verzonden|verstuurd|gestuurd) (?:vanaf|vanuit|via|met|van|door) .{1,60}",
      "outlook voor .{1,40} (?:downloaden|ophalen)",
      "(?:download|haal|krijg) outlook voor .{1,60}",
    ].join("|") +
    ")\\s*$",
  "i",
);
// What Microsoft puts on top of a mail from somebody who does not write often ("first contact safety tip"): in a first mail, and above our line in a quote.
const TIP = /^[\s>*|[]*(?:you don.?t often get e-?mail from|some people who received this message don.?t often get e-?mail from)\b/i;

// What says nothing by itself, above a quoted mail: "Hoi Anna,", a signature, or "zie mijn antwoorden hieronder". Then the answer stands between the quoted lines.
const GREETING = /^(?:hoi|hallo|hi|hey|hello|beste|dag|goede(?:morgen|middag|navond|avond|dag)|dear|good (?:morning|afternoon|evening))(?:(?:\s+[^\s,.!?:]+){0,4}\s?,|(?:\s+[^\s,.!?:]+)?[.!]?)$/i;
const CLOSING = /^(?:--$|(?:met )?(?:vriendelijke|hartelijke) groet|groet(?:en|jes)?(?!\p{L})|mvg(?!\p{L})|(?:(?:kind|best|warm) )?regards(?!\p{L}))/iu;
const ANSWERS = /(?<!\p{L})(?:zie|antwoord(?:en)?|geantwoord|reacties?|gereageerd|opmerkingen|see|answer(?:s|ed)?|repl(?:y|ies|ied)|comments?)(?!\p{L})/iu;
const BELOW = /(?<!\p{L})(?:hieronder|onderstaande?|zie onder[.:!]*$|tussen de (?:regels|tekst|vragen)|below|inline|between the lines|in (?:het )?(?:rood|blauw|groen|red|blue|green))(?!\p{L})/iu;

const QUOTED = /^\s*>/;
const blank = (line: string) => !/[^\s>*|]/.test(line);
const withoutLinks = (line: string) => line.replace(/<(?:https?|mailto):[^\s<>]*>|\[https?:[^\s\][]*\]/gi, "").trimEnd();
const toText = (list: string[]) => list.join("\n").replace(/\n{3,}/g, "\n\n").trim();

/** U+034F only stands in the filler behind the hidden preview line of our own mail: what is before it is never his. Other invisible characters just go. */
const toLines = (text: string) =>
  text
    .split(/\r\n?|\n/)
    .map((line) => line.slice(line.lastIndexOf("\u034f") + 1).replace(/[\u00a0\u2007\u202f]/g, " ").replace(/[\u200b-\u200f\u2060\ufeff\u00ad]/g, "").trimEnd())
    .filter((line) => !TIP.test(line));

/** Whether this line is about our own mail. */
type Mine = (line: string) => boolean;

function trim(list: string[]) {
  while (list.length && blank(list.at(-1)!)) list.pop();
  return list;
}
function withoutLast(list: string[]) {
  list.pop();
  return trim(list);
}

/** "[cid:image001.png@01DC...]", "[image]" and "<https://...>" do not count as words. An emoji does, and so does a single "?". */
const hasWords = (text: string) =>
  /[\p{L}\p{N}\p{Extended_Pictographic}?!]/u.test(text.replace(/\[(?:cid|image|afbeelding|https?|data)\b[^\]\n]{0,300}\]/gi, " ").replace(/<https?:[^\s<>]*>/gi, " "));
function isNoAnswer(text: string) {
  const list = text.split("\n").filter((line) => !blank(line));
  if (GREETING.test(list[0]!)) list.shift();
  const end = list.findIndex((line) => CLOSING.test(line));
  const said = end < 0 ? list : list.slice(0, end);
  const last = said.at(-1) ?? "";
  return !last || (said.join(" ").length < 120 && ANSWERS.test(last) && BELOW.test(last));
}

/** Whether a mail program put the header of a quoted mail in these lines. */
const hasHeader = (list: string[]) => list.filter((line) => FIELD.test(line)).length > 2 || (WROTE.test(list.join(" ")) && WHEN.test(list.join(" ")));

/** Where the "From: / Sent: / To: / Subject:" that ends the list begins, or -1. In a language we do not know it has to name our mail, or say when it was sent: "Name: / Phone: / E-mail:" is what somebody wrote. */
function fieldsAtEnd(list: string[], mine: Mine) {
  let start = -1;
  let known = 0;
  let labels = 0;
  let ours = false;
  let dated = false;
  for (let i = list.length - 1; i >= 0 && list.length - i <= 14 && !blank(list[i]) && !RULE.test(list[i]) && !ANY_BANNER.test(list[i]); i--) {
    ours ||= mine(list[i]);
    dated ||= /\b(?:19|20)\d{2}\b/.test(list[i]) && /\b\d{1,2}[:.h]\d{2}\b/.test(list[i]);
    if (FIELD.test(list[i])) known++;
    if (LABEL.test(list[i])) {
      labels++;
      start = i;
    }
  }
  return known >= 3 || (labels >= 2 && ours) || (labels >= 3 && dated) ? start : -1;
}

/** Where the "On 21 Dec 2026, at 10:15, Support <support@example.com> wrote:" that ends the list begins, or -1. It can be cut into several lines. */
function wroteAtEnd(list: string[], mine: Mine) {
  if (!/[:>][\s*]*$/.test(list.at(-1) ?? "")) return -1;
  let least = -1;
  for (let n = 1; n <= 4 && n <= list.length; n++) {
    const part = list.slice(-n);
    const joined = part.join(" ");
    if (blank(part[0])) break;
    if ([WHEN.test(joined), ADDRESS.test(joined), WROTE.test(joined), mine(joined)].filter(Boolean).length < 2) continue;
    if (STARTS.test(part[0])) return list.length - n;
    if (least < 0 && (joined.match(/</g)?.length ?? 0) >= (joined.replace(/^\s*>+/, "").match(/\S>/g)?.length ?? 0)) least = list.length - n;
  }
  return least;
}

/**
 * Takes away what the mail program put between the answer and the quoted mail. Something can stand between that header and
 * our line; then the header has to name our mail. Gives those lines: the hidden preview line of our mail, or what he typed there.
 */
function withoutHeader(list: string[], mine: Mine) {
  trim(list);
  let start = -1;
  let between: string[] = [];
  for (let end = list.length; start < 0 && end > 0 && end > list.length - 8; end--) {
    const part = list.slice(0, end);
    if (blank(part.at(-1)!)) continue;
    start = fieldsAtEnd(part, mine);
    if (start < 0) start = wroteAtEnd(part, mine);
    if (end < list.length && !part.slice(start).some(mine)) start = -1;
    if (start >= 0) between = list.slice(end);
  }
  if (start >= 0) list.length = start;
  trim(list);
  while (list.length && (RULE.test(list.at(-1)!) || BANNER.test(list.at(-1)!) || (ANY_BANNER.test(list.at(-1)!) && (start >= 0 || WROTE.test(list.at(-1)!))))) withoutLast(list);
  return between;
}

function withoutDevice(list: string[]) {
  trim(list);
  for (let n = 0; n < 2 && list.length && DEVICE.test(withoutLinks(list.at(-1)!)); n++) {
    withoutLast(list);
    if (list.length && /^\s*--$/.test(list.at(-1)!)) withoutLast(list);
  }
  return list;
}

/** Where the first quoted mail begins, in Dutch and English. -1 = no idea. */
function quoteStart(list: string[], mine: Mine) {
  for (let i = 0; i < list.length; i++) {
    if (blank(list[i])) continue;
    if (BANNER.test(list[i])) return i;
    let known = 0;
    for (let j = i; j < list.length && j < i + 9 && FIELD.test(list[i]) && !blank(list[j]); j++) if (FIELD.test(list[j])) known++;
    if (known >= 3) return i && RULE.test(list[i - 1]) ? i - 1 : i;
    if (WROTE.test(list[i])) {
      // Gmail breaks inside the address: "Op 12 december 2016 19:05 schreef Support <" and "support@example.com>:"
      const end = /:[\s*]*$/.test(list[i]) ? i : ONLY_ADDRESS.test(list[i + 1] ?? "") ? i + 1 : -1;
      const from = Math.max(0, end - 3); // it looks at no more than four lines
      const start = end < 0 ? -1 : wroteAtEnd(list.slice(from, end + 1), mine);
      if (start >= 0) return from + start;
    }
  }
  return -1;
}

/** A whole word. An address with any capitals, but a name only as it is written: "Rond" does not stand in "achtergrond" or "rond 10 uur". */
const sign = (part: string) => new RegExp(`(?<![\\p{L}\\p{N}])${part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, part.includes("@") ? "iu" : "u");

/**
 * The new words in the plain text of a mail. `opens`: it opens a ticket, or it is a forward; without our line only the line of a
 * phone goes then. `ours`: what only the header of our own mail holds, so the address and the name that Rond sends from, and
 * "[#12]". `direct` false: it answers a mail that is not of Rond, so what is quoted can be talk between colleagues. `files`: how
 * many somebody sent along; with those a greeting is enough. The text is empty when there is only a picture, or when somebody has
 * to look. `line`: our line was in it, so it answers a mail of Rond. `says`: who that line said would read the answer. `cut`:
 * another mail stands in it, and that stayed out.
 */
export function newWords(
  text: string,
  { opens = false, ours = [], direct = true, files = 0 }: { opens?: boolean; ours?: string[]; direct?: boolean; files?: number } = {},
): { text: string; line: boolean; says?: "reply" | "note"; cut?: true } {
  const list = toLines(text);
  const signs = ours.filter(Boolean).map(sign);
  const mine: Mine = (line) => signs.some((one) => one.test(line));
  const at = list.findIndex((line) => OURS.test(line));
  const line = at >= 0;
  let says = line ? saidBy(list[at], list[at + 1]) : undefined;
  const answer = (words: string, cut = false) => ({ text: hasWords(words) ? words : "", line, says, ...(cut && { cut }) });

  if (line) {
    // With a ">" in front of our line, the lines with one right above it are of our mail too: the hidden preview line, or a header.
    const quoted = QUOTED.test(list[at]);
    const top = quoted ? list.findLastIndex((line, i) => i < at && !QUOTED.test(line)) + 1 : at;
    const before = list.slice(0, top);
    // Apple Mail puts its "On ... wrote:" behind the ">" as well. Then he wrote all that stands above it.
    const between = hasHeader(list.slice(top, at)) ? [] : withoutHeader(before, mine);
    // Another mail between his words and ours is the one that he answers. Then our line said nothing to him.
    const other = quoteStart(before, mine);
    const deeper = /^\s*>\s*>/.test(list[at]);
    if (says === "reply" && (other >= 0 || deeper)) says = undefined;
    const talk = !direct && other >= 0;
    let above = toText(withoutDevice(talk ? before.slice(0, other) : before));
    // Nothing left, and what went was not certainly a header ("Times: / From: 10:00 / To: 12:00"): then it is what he wrote.
    const gone = list.slice(0, at);
    if (!hasWords(above) && !talk && !gone.some(mine) && !hasHeader(gone) && hasWords(toText(withoutDevice([...gone])))) above = toText(gone);
    // Our line asks for it: typed right above it, so below the header. Our preview line can stand there too: the heading of our mail, and more.
    const first = list.slice(at + 1).filter((line) => !blank(line)).slice(0, 3);
    const isOurs = (line: string) => (quoted && QUOTED.test(line)) || first.some((one) => line.trim().startsWith(`${one.trim()}.`));
    const typed = talk ? "" : toText(withoutDevice(between.filter((line) => !isOurs(line))));
    // Typed below or between: only certain when the quoted lines have a ">" in front.
    const under = quoted ? list.slice(at).filter((line) => !QUOTED.test(line)) : [];
    const signature = under.indexOf("--");
    const below = toText(withoutDevice(signature < 0 ? under : under.slice(0, signature)));
    const words = [above, typed, below].filter(hasWords);
    return answer(!files && words.at(-1) === above && isNoAnswer(above) ? "" : words.join("\n\n"), talk || deeper);
  }
  if (opens) return answer(toText(withoutDevice([...list]))); // a phone writes under its first mail as well
  const start = quoteStart(list, mine);
  const above = start < 0 ? "" : toText(withoutDevice(list.slice(0, start)));
  if (!hasWords(above)) return answer(start < 0 || direct ? toText(withoutDevice(list)) : "");
  // The header of our own mail names us. Any other mail he put in himself, or it is the one that he answers.
  return answer(!files && isNoAnswer(above) ? "" : above, !list.slice(start, start + 9).some(mine));
}

/** Never half an emoji. */
const atMost = (text: string, most: number) => (text.length <= most ? text : `${text.slice(0, most - 1).replace(/[\ud800-\udbff]$/, "")}…`);
/** Where a picture stood in the mail. The picture itself comes along, or its name does. Line by line: a pattern for blanks before a line end is slow on many blanks. */
const withoutPlaces = (text: string) =>
  text
    .replace(/\[cid:[^\]\n]{1,300}\]/gi, "")
    .split("\n")
    .map((line) => line.trimEnd())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n");

/** `files`: what somebody sent along, without small pictures of a signature. `picture`: it can be shown. */
type Sent = { picture: boolean }[];

/**
 * What people read in Rond: the text, and when it `opens` a ticket the title. Nobody can change a title, so it has to be right
 * at once. What is between brackets is all that Rond says itself. `cut`: it was too long, the rest is only in the mailbox.
 */
export function words(mail: { opens: boolean; subject: string | null; text: string; name: string; files: Sent }, language: "en" | "nl"): { title: string; body: string; cut: boolean } {
  const say = TEXTS[language].byMail;
  const subject = oneLine(plainSubject(mail.subject ?? ""));
  let title = "";
  let body = withoutPlaces(clean(mail.text)).trim();
  if (mail.opens) {
    const first = body.split("\n").map(oneLine).find((line) => line.length >= 3);
    title = atMost(subject.length >= 3 ? subject : (first ?? say.untitled.replace("{{name}}", mail.name)), MOST_TITLE);
  }
  // No title, too long for one, or too short to be one: then the subject stands above the text, so that nothing of it is lost.
  if (title !== subject && /[\p{L}\p{N}]/u.test(subject)) body = `${subject}\n\n${body}`.trim();
  if (!body) body = !mail.files.length ? (subject ? say.onlySubject : say.nothing) : mail.files.every((file) => file.picture) ? say.onlyPicture : say.onlyFile;
  return { title, body: atMost(body, MOST_TEXT), cut: body.length > MOST_TEXT };
}

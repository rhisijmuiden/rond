/**
 * A mailbox of Microsoft 365 as Graph shows it to an app that may only read; graph-mock.ts has it behind its server. It is
 * awkward where the real one is. Every test that reads ends with a look at `mistakes`: what such an app must never do.
 */
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { GraphMessage } from "../src/index.ts";
import type { Answer } from "./graph-mock.ts";
import { EXCHANGE, bounce, holiday, inside, lines, type Line, type Post } from "./mail-lines.ts";

const MINUTE = 60_000;
/** How Graph says no: the status, and the words that nobody may lean on. */
const ERRORS = {
  BadRequest: [400, "Invalid request."],
  InefficientFilter: [400, "The restriction or sort order is too complex for this operation."],
  ErrorInvalidIdMalformed: [400, "Id is malformed."],
  ErrorAccessDenied: [403, "Access is denied. Check credentials and try again."],
  ErrorGroupIsUsedInNonGroupURI: [403, "Group Shard is used in non-Groups URI."],
  ErrorInvalidUser: [404, "The requested user 'x@example.com' is invalid."],
  MailboxNotEnabledForRESTAPI: [404, "The mailbox is either inactive, soft-deleted, or is hosted on-premise."],
  ErrorItemNotFound: [404, "The specified object was not found in the store."],
  MethodNotAllowed: [405, "The OData request is not supported."],
  ApplicationThrottled: [429, "Application is over its MailboxConcurrency limit."],
  ErrorInternalServerError: [500, "An internal server error occurred. The operation failed."],
} as const;
type ErrorCode = keyof typeof ERRORS;
/** What somebody can ask of a mail and of a file. Graph has more, but anything else here is a mistake in a question. */
const MESSAGE = ["id", "internetMessageId", "subject", "from", "sender", "toRecipients", "ccRecipients", "receivedDateTime", "sentDateTime", "isDraft", "hasAttachments", "body", "internetMessageHeaders"];
const ATTACHMENT = ["id", "name", "contentType", "size", "isInline"];

export interface FileInMail {
  name?: string | null;
  contentType?: string | null;
  bytes?: Buffer;
  isInline?: boolean;
  /** item: a mail in the mail. link: a file in OneDrive. */
  type?: "file" | "item" | "link";
  /** What Graph says that the size is. Otherwise 260 bytes more than it is, as the real one does. */
  size?: number;
  /** What Graph says the first times that somebody asks for the file. */
  fails?: ErrorCode[];
  /** The connection breaks after so many bytes. */
  cut?: number;
}

export interface Item {
  id: string;
  folder: string;
  /** A list shows it from this moment on. */
  visible: number;
  text: string;
  files: FileInMail[];
  /** Tag and value: the class of the mail (0x1a), In-Reply-To (0x1042) and References (0x1039). */
  properties: [string, string][];
  /** The fields as Graph gives them. A test can change them. With a `body` in here, that is the body, whatever was asked for. */
  fields: Omit<GraphMessage, "id">;
}

export interface Delivery {
  from?: string;
  name?: string;
  to?: string[];
  cc?: string[];
  subject?: string;
  text?: string;
  itemClass?: string | null;
  /** Makes the header lines: `inside`, `outside` or something of your own. null: there are none, as with a mail that somebody dragged in. */
  headers?: ((post: Post) => Line[]) | null;
  messageId?: string;
  /** The Message-ID in In-Reply-To, and what is in References. */
  answers?: string;
  references?: string;
  /** Where Graph shows those two. Nobody ever saw which it is. */
  parentsIn?: "headers" | "properties" | "both";
  /** When it came in, when the sender says that he sent it, and from when a list shows it. */
  at?: number;
  sentAt?: number;
  visible?: number;
  files?: FileInMail[];
  folder?: string;
  fields?: Partial<GraphMessage>;
}

const who = (address: string, name = address.split("@")[0]) => ({ emailAddress: { name, address } });
const seconds = (ms: number) => `${new Date(ms).toISOString().slice(0, 19)}Z`;
const byTime = (a: Item, b: Item) => b.fields.receivedDateTime!.localeCompare(a.fields.receivedDateTime!);

export class MailboxMock {
  address = "support@example.com";
  /** Other addresses with a mailbox, an empty one. */
  others = ["jan@example.com"];
  /** The mailboxes that the app may read, as somebody set it up in Exchange. "all": without a scope. What somebody allowed in Entra is in the token (`claims.roles`). */
  open: string[] | "all" = [this.address];
  /** The clock of Exchange. */
  now = () => Date.now();
  items: Item[] = [];
  /** Every question, as somebody would write it. */
  asked: string[] = [];
  mistakes: string[] = [];
  /** What still has to go wrong: see `play`. */
  plays: { when: RegExp; how: ErrorCode | "cut" | "line" | Answer; times: number }[] = [];
  private known: { open: string[] | "all"; since: number; asked: number } | null = null;
  private busy = new Set<ServerResponse>();
  private count = 0;

  /** A mail comes in: from a colleague, when nothing else is said. */
  deliver({ from = "jan@example.com", name = "Jan Jansen", to = [this.address], cc = [], subject = "Geen geluid", text = "Er is geen geluid.", itemClass = "IPM.Note", headers = inside, messageId, answers, references = answers, parentsIn = "both", at = this.now(), sentAt = at, visible = at, files = [], folder = "inbox", fields }: Delivery = {}): Item {
    const n = ++this.count;
    const id = messageId ?? `<AM0PR00MB${n}@AM0PR00MB0001.EURPRD00.PROD.OUTLOOK.COM>`;
    const parents = [answers && `In-Reply-To: ${answers}`, references && `References: ${references}`].filter(Boolean).join("\n");
    const properties: [string, string | null | undefined][] = [["0x1a", itemClass], ...(parentsIn === "headers" ? [] : ([["0x1042", answers], ["0x1039", references]] as [string, string | undefined][]))];
    const item: Item = {
      id: `AAkALgAAAAAAHYQDEapmEc2byACqAC-EWg0A${String((n + 1) >> 1).padStart(35, "0")}${n % 2 ? "b" : "B"}`, // two in a row differ in one capital only
      folder,
      visible,
      text,
      files,
      properties: properties.filter((one): one is [string, string] => !!one[1]),
      fields: {
        internetMessageId: id,
        subject,
        from: who(from, name),
        sender: who(from, name),
        toRecipients: to.map((one) => who(one)),
        ccRecipients: cc.map((one) => who(one)),
        receivedDateTime: seconds(at),
        sentDateTime: seconds(sentAt),
        isDraft: false,
        ...(headers && { internetMessageHeaders: [...headers({ from, name, to: to[0], subject, messageId: id, at: new Date(at) }), ...(parents && parentsIn !== "properties" ? lines(parents) : [])] }),
        ...fields,
      },
    };
    this.items.push(item);
    return item;
  }

  /** Whoever got a mail from Rond answers it, with below it what Outlook puts there. `raw` is that mail, as in `mails` of the stand-in. */
  answer(raw: string, { words = "Het is de rode kabel.", preview, ...mail }: Delivery & { words?: string; preview?: Preview } = {}) {
    const got = received(raw, preview);
    const quote = ["_".repeat(32), `Van: Support <${this.address}>`, "Verzonden: zaterdag 26 december 2026 9:01", `Aan: ${got.to}`, `Onderwerp: ${got.subject}`, "", got.text].join("\r\n");
    return this.deliver({ from: got.to, subject: `RE: ${got.subject}`, text: `${words}\r\n\r\n${quote}`, answers: got.messageId, ...mail });
  }
  /** Exchange says that a mail of Rond did not arrive. */
  bounce(raw: string, mail: Delivery = {}) {
    const { messageId, subject } = received(raw);
    return this.deliver({ from: EXCHANGE, name: "Microsoft Outlook", subject: `Onbestelbaar: ${subject}`, text: "Bezorging is mislukt.", itemClass: "REPORT.IPM.Note.NDR", headers: bounce, answers: messageId, ...mail });
  }
  /** Whoever got a mail from Rond is away. */
  holiday(raw: string, mail: Delivery = {}) {
    const { messageId, subject, to } = received(raw);
    return this.deliver({ from: to, subject: `Automatisch antwoord: ${subject}`, text: "Ik ben er maandag weer.", itemClass: "IPM.Note.Rules.OofTemplate.Microsoft", headers: holiday, answers: messageId, ...mail });
  }
  /** Somebody deletes it for good. */
  remove(item: Item) {
    this.items = this.items.filter((one) => one !== item);
  }

  /**
   * The next questions that look like this get another answer: an error of Graph, the status, body and header lines (none: no
   * answer at all), "cut" for JSON that stops halfway, or "line" for a connection that breaks.
   */
  play(when: RegExp, how: ErrorCode | "cut" | "line" | Answer, times = 1) {
    this.plays.push({ when, how, times });
  }

  /** What somebody set up in Exchange counts later: it remembers what an app may do until nobody asked for half an hour, or for two hours. */
  private lets(address: string, token: string) {
    const now = this.now();
    if (!this.known || now - this.known.asked >= 30 * MINUTE || now - this.known.since >= 120 * MINUTE) this.known = { open: structuredClone(this.open), since: now, asked: now };
    this.known.asked = now;
    return /"Mail\.Read/.test(Buffer.from(token.split(".")[1] ?? "", "base64url").toString()) || this.known.open === "all" || this.known.open.includes(address);
  }

  /** Everything under /users of Graph besides sendMail. */
  async serve(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url!, `http://${req.headers.host}`);
    const [, address = "", path = ""] = /\/users\/([^/]+)(\/.*)?$/.exec(decodeURIComponent(url.pathname)) ?? [];
    const question = `/users/${address}${path}${decodeURIComponent(url.search)}`;
    const prefer = String(req.headers.prefer);
    const select = url.searchParams.get("$select")?.split(",");
    this.asked.push(question);
    await new Promise(setImmediate); // for who hung up halfway the last answer
    const mistakes = {
      "that is not reading": req.method !== "GET",
      "ids that change when a mail moves": !prefer.includes('IdType="ImmutableId"'),
      "no client-request-id": !req.headers["client-request-id"],
      "whole mails in a list": path.endsWith("/messages") && (!select || select.includes("body")),
      "two questions at the same time": this.busy.size > 0,
    };
    for (const [what, wrong] of Object.entries(mistakes)) if (wrong) this.mistakes.push(`${what}: ${question}`);
    this.busy.add(res);
    res.once("close", () => this.busy.delete(res));

    const play = this.plays.find((one) => one.times > 0 && one.when.test(question));
    if (play) play.times--;
    const give = (status: number, body?: unknown, more: Record<string, string> = {}) => {
      const text = typeof body === "string" ? body : body === undefined ? "" : JSON.stringify(body);
      res.writeHead(status, { "content-type": typeof body === "string" ? "text/html" : "application/json", "request-id": randomUUID(), ...more });
      res.end(play?.how === "cut" ? text.slice(0, -40) : text);
    };
    const refuse = (code: ErrorCode, message: string = ERRORS[code][1]) => give(ERRORS[code][0], { error: { code, message } }, code === "ApplicationThrottled" ? { "retry-after": "9" } : {});
    if (play?.how === "line") return void res.destroy();
    if (Array.isArray(play?.how)) return void (play.how[0] && give(play.how[0], play.how[1], play.how[2]));
    if (play && play.how !== "cut") return refuse(play.how as ErrorCode);

    if (!this.lets(address.toLowerCase(), String(req.headers.authorization))) return refuse("ErrorAccessDenied");
    const own = address.toLowerCase() === this.address;
    if (!own && !this.others.includes(address.toLowerCase())) return refuse("ErrorInvalidUser");
    /** Only what was asked for, and always the id and what kind of thing it is. */
    const pick = (all: Record<string, unknown>, names = Object.keys(all)) => Object.fromEntries(Object.entries(all).filter(([name]) => name.startsWith("@") || name === "id" || names.includes(name)));
    const strange = (known: string[]) => {
      const name = select?.find((one) => !known.includes(one));
      if (name) refuse("BadRequest", `Could not find a property named '${name}'.`);
      return !!name;
    };
    const show = ({ id, text, fields }: Item) => {
      const body = prefer.includes('body-content-type="text"') ? { contentType: "text", content: text } : { contentType: "html", content: `<html><body>${text}</body></html>` };
      return { "@odata.etag": 'W/"AAAA"', id, hasAttachments: false, body, ...fields };
    };
    const inbox = own ? this.items.filter((item) => item.folder === "inbox" && item.visible <= this.now()) : [];

    if (path === "/mailFolders/inbox") return give(200, pick({ id: "AAMkAAAA", displayName: "Postvak IN", totalItemCount: inbox.length }, select));
    if (path === "/mailFolders/inbox/messages") {
      const order = url.searchParams.get("$orderby");
      const since = /^receivedDateTime ge (\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ)$/.exec(url.searchParams.get("$filter") ?? "")?.[1];
      if (!since) return refuse(order ? "InefficientFilter" : "BadRequest");
      if (strange(MESSAGE)) return;
      // Nobody promises an order to who does not ask for one, so then it is a strange one.
      inbox.sort(order === "receivedDateTime desc" ? byTime : (a, b) => a.id.slice(-4).localeCompare(b.id.slice(-4)));
      // $skip also counts what the filter keeps out. So whoever counts mails to make the next address goes wrong.
      let at = Number(url.searchParams.get("$skip") ?? 0);
      const page: Item[] = [];
      for (const top = Number(url.searchParams.get("$top") ?? 10); at < inbox.length && page.length < top; at++) if (inbox[at]!.fields.receivedDateTime! >= since) page.push(inbox[at]!);
      const more = inbox.slice(at).some((item) => item.fields.receivedDateTime! >= since);
      url.searchParams.set("$skip", String(at));
      return give(200, { value: page.map((item) => pick(show(item), select)), ...(more && { "@odata.nextLink": url.href }) });
    }

    const [, id = "", files, fileId, value] = /^\/messages\/([^/]+)(\/attachments(?:\/([^/]+)(\/\$value)?)?)?$/.exec(path) ?? [];
    if (!/^[\w-]{72}$/.test(id)) return refuse("ErrorInvalidIdMalformed");
    const item = own && this.items.find((one) => one.id === id);
    if (!item) return refuse("ErrorItemNotFound");
    if (!files) {
      if (strange(MESSAGE)) return;
      // Graph writes "String 0x1a" when somebody asked for "String 0x001A".
      const tags = [...(url.searchParams.get("$expand") ?? "").matchAll(/id eq 'String (0x[0-9a-f]+)'/gi)].map(([, tag]) => Number(tag));
      const found = item.properties.filter(([tag]) => tags.includes(Number(tag))).map(([tag, value]) => ({ id: `String ${tag}`, value }));
      return give(200, { ...pick(show(item), select), ...(found.length && { singleValueExtendedProperties: found }) });
    }
    const about = (file: FileInMail, n: number) => ({
      "@odata.type": `#microsoft.graph.${{ file: "fileAttachment", item: "itemAttachment", link: "referenceAttachment" }[file.type ?? "file"]}`,
      id: `${id}ABEgAQ${n}=`,
      name: file.name ?? null,
      contentType: file.contentType ?? null,
      size: file.size ?? (file.bytes?.length ?? 1000) + 260,
      isInline: file.isInline ?? false,
      ...(!select && { contentBytes: file.bytes?.toString("base64") }), // so whoever does not say what he wants gets all of it
    });
    if (!fileId) return strange(ATTACHMENT) ? undefined : give(200, { value: item.files.map((file, n) => pick(about(file, n), select)) });
    const file = item.files.find((one, n) => about(one, n).id === fileId);
    if (!file || !value) return refuse("ErrorItemNotFound");
    if (file.type === "link") return refuse("MethodNotAllowed");
    const fails = file.fails?.shift();
    if (fails) return refuse(fails);
    // In pieces, and nobody says how many there will be.
    const bytes = (file.bytes ?? Buffer.from("From: ...")).subarray(0, file.cut);
    res.writeHead(200, { "content-type": file.contentType ?? "application/octet-stream", "request-id": randomUUID() });
    for (let at = 0; at < bytes.length && !res.destroyed; at += 65_536) if (!res.write(bytes.subarray(at, at + 65_536))) await Promise.race([once(res, "drain"), once(res, "close")]);
    if (file.cut === undefined) res.end();
    else res.destroy();
  }
}

/** What becomes of the hidden line that an inbox shows after the subject, when Exchange makes text of a mail. Nobody ever saw which it is. */
export type Preview = "gone" | "shown" | "filler";

const SIGNS: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', nbsp: "\u00a0", zwnj: "\u200c" };
/** From HTML to text as Exchange does it, for the HTML that Rond sends. */
const plain = (html: string, preview: Preview) =>
  html
    .replace(/<head>.*?<\/head>|<!--.*?-->|<!doctype[^>]*>/gis, "")
    .replace(/<div style="display:none.*?<\/div>/is, (div) => (preview === "gone" ? "" : `${preview === "shown" ? div.replace(/&#847;|&zwnj;|&nbsp;/g, "") : div}\r\n`))
    .replace(/<a [^>]*href="([^"]*)"[^>]*>(.*?)<\/a>/gis, "$2&lt;$1&gt;")
    .replace(/<br>/gi, "\r\n")
    .replace(/<\/(p|h1)>/gi, "\r\n\r\n")
    .replace(/<\/tr>/gi, "\r\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&(?:#(\d+)|(\w+));/g, (all, number, name) => (number ? String.fromCodePoint(Number(number)) : (SIGNS[name] ?? all)))
    .replace(/(\r\n){3,}/g, "\r\n\r\n")
    .trim();

const quoted = (text: string) => Buffer.from(text.replace(/=\r\n/g, "").replace(/=([0-9A-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16))), "latin1");
const decoded = (text: string, way = "") => (/^b/i.test(way) ? Buffer.from(text, "base64") : /^q/i.test(way) ? quoted(text) : Buffer.from(text, "latin1")).toString();
/** The header lines of a mail or a part of one, by their name in small letters, and what is below them. */
function split(raw: string) {
  const end = raw.indexOf("\r\n\r\n");
  const head = raw.slice(0, end).replace(/\r\n[ \t]+/g, " ").trim().split("\r\n");
  return { head: Object.fromEntries(head.map((line) => [line.slice(0, line.indexOf(":")).toLowerCase(), line.slice(line.indexOf(":") + 1).trim()])), body: raw.slice(end + 4) };
}

/** A mail that Rond sent, in the mailbox of who got it. Exchange throws the text away as soon as there is HTML, and makes a new one of that. */
export function received(raw: string, preview: Preview = "gone") {
  const { head, body } = split(raw);
  const border = /boundary="?([^";]+)/.exec(head["content-type"]!)?.[1];
  const parts = border ? body.split(`--${border}`).slice(1, -1).map(split) : [{ head, body }];
  const last = parts.at(-1)!;
  const text = decoded(last.body, last.head["content-transfer-encoding"]);
  return {
    messageId: head["message-id"]!,
    to: /<?([^<>\s]+@[^<>\s]+)>?$/.exec(head.to!)![1]!,
    subject: head.subject!.replace(/\?=\s+=\?/g, "?==?").replace(/=\?UTF-8\?([BQ])\?([^?]*)\?=/gi, (_, way, word) => decoded(word.replaceAll("_", " "), way)),
    text: last.head["content-type"]!.startsWith("text/html") ? plain(text, preview) : text,
  };
}

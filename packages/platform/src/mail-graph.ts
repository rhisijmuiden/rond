import { randomUUID } from "node:crypto";
import type { MailMessage, SentMessageInfo, Transport } from "nodemailer";
import { graphBase } from "./backup/targets/onedrive.js";
import { HttpError } from "./context.js";
import { reason } from "./mail.js";
import { authority, type SsoConfig, type SsoService } from "./sso.js";

/**
 * Mail through Microsoft Graph, as the app that people sign in with: no mail server and no password. That app may only use
 * the mailbox that an administrator of Microsoft 365 opens for it. Reading changes nothing there: a mail stays unread.
 * https://learn.microsoft.com/graph/api/user-sendmail and https://learn.microsoft.com/exchange/permissions-exo/application-rbac
 */

/** An access token is good for about an hour. This long before the end we ask for another one. */
const RENEW_BEFORE_S = 5 * 60;

type Who = { emailAddress?: { name?: string; address?: string } | null };
/** What a list gives: no more than what is needed to know that a mail is there. */
export type ListedMail = { id: string; internetMessageId?: string; receivedDateTime?: string; sentDateTime?: string; subject?: string | null; from?: Who | null };
/** One mail as Graph gives it. The body is plain text; when it is not, `contentType` says so. */
export type GraphMessage = ListedMail & {
  "@odata.type"?: string;
  sender?: Who | null;
  toRecipients?: Who[];
  ccRecipients?: Who[];
  isDraft?: boolean;
  body?: { contentType?: string; content?: string } | null;
  internetMessageHeaders?: { name?: string | null; value?: string | null }[] | null;
  /** The class of the mail (0x001A), In-Reply-To (0x1042) and References (0x1039). Graph writes the number in its own way. */
  singleValueExtendedProperties?: { id: string; value?: string }[] | null;
};
export type ListedFile = { "@odata.type"?: string; id: string; name?: string | null; contentType?: string | null; size?: number; isInline?: boolean };

export interface ReadsMail {
  /** Is it a mailbox, and may Rond read it? */
  inbox(mailbox: string): Promise<{ total: number }>;
  /** Page by page, newest first, from this moment on. */
  list(mailbox: string, since: string, pageSize: number): AsyncIterable<ListedMail[]>;
  /** null: it is not there any more. */
  read(mailbox: string, id: string): Promise<GraphMessage | null>;
  files(mailbox: string, id: string): Promise<ListedFile[]>;
  /** null: larger than `atMost`, whatever Graph said about the size. */
  file(mailbox: string, id: string, fileId: string, atMost: number): Promise<Buffer | null>;
  /** The permissions in the token that open the mail of everybody. Empty too when the token cannot be read. */
  opensAll(): Promise<string[]>;
  /** Only for the mailbox of who turned reading on. null: Microsoft knows no mailbox with this address, so nobody can tell. */
  opens(address: string): Promise<boolean | null>;
}

/** Microsoft, the line or the settings: whoever reads stops for now. Anything else that is thrown is about the one mail. */
export class MailboxTrouble extends HttpError {
  declare code: "mailbox_denied" | "mailbox_missing" | "mailbox_unreachable" | "mail_needs_app" | "mail_app_secret" | "mail_app_unknown" | "mail_app_failed";
  /** Microsoft said how long to wait. */
  retryAfterS?: number;
  /** It used up one of the attempts of the mail that was asked for, or that mail is first in line for ever. */
  counts = false;
  constructor(statusCode: number, code: MailboxTrouble["code"], { message, ...more }: { message?: string; cause?: unknown; retryAfterS?: number; counts?: boolean } = {}) {
    super(statusCode, code, message);
    Object.assign(this, more);
  }
}

const MB = 1024 * 1024;
const IN_A_LIST = "id,internetMessageId,receivedDateTime,sentDateTime,subject,from";
const OF_ONE_MAIL = "id,internetMessageId,subject,from,sender,toRecipients,ccRecipients,receivedDateTime,sentDateTime,isDraft,body,internetMessageHeaders";
/** `singleValueExtendedProperties` of a mail. A space is %20: nobody knows whether a + works between the quotes. */
const PROPERTIES = `&$expand=singleValueExtendedProperties($filter=${["0x001A", "0x1042", "0x1039"].map((tag) => `id%20eq%20'String%20${tag}'`).join("%20or%20")})`;

const box = (mailbox: string) => `${graphBase()}/users/${encodeURIComponent(mailbox)}`;

interface Access {
  /** Tenant, app and secret that it is for. */
  app: string;
  /** Also while Microsoft still has to answer, so whoever needs one meanwhile waits for the same. */
  token: Promise<string>;
  until: number;
}

/** With a code, there is a text that says what to do; what Microsoft said is then only for the log. */
const failed = (said: string, code?: string) => (code ? Object.assign(new HttpError(502, code), { cause: new Error(said) }) : new HttpError(502, "mail_app_failed", said));

/** What Microsoft said, without the numbers at the end that only its helpdesk can use. */
const words = (res: Response, code?: string, text = "") => [code ?? `HTTP ${res.status}`, text.split(/\s+Trace ID:/)[0]].filter(Boolean).join(": ");

/** How long Microsoft wants to be left alone: a number of seconds or, by the rules of HTTP, a moment. */
function retryAfter(res: Response) {
  const said = res.headers.get("retry-after") ?? "";
  const seconds = /^\d+$/.test(said) ? Number(said) : Math.ceil((Date.parse(said) - Date.now()) / 1000);
  return seconds > 0 ? seconds : undefined;
}

async function askToken({ tenantId, clientId, clientSecret }: Readonly<SsoConfig>) {
  const res = await fetch(`${authority()}/${tenantId}/oauth2/v2.0/token`, {
    method: "POST",
    body: new URLSearchParams({ grant_type: "client_credentials", client_id: clientId, client_secret: clientSecret, scope: "https://graph.microsoft.com/.default" }),
    signal: AbortSignal.timeout(15_000),
  }).catch((err: Error) => Promise.reject(failed(reason(err))));
  const answer = (await res.json().catch(() => null)) as { access_token?: string; expires_in?: number; error?: string; error_description?: string } | null;
  // Anything else than these characters cannot be sent, and `fetch` would put the whole token in its error.
  if (/^[\w.~+/-]+=*$/.test(answer?.access_token ?? "")) return { token: answer!.access_token!, seconds: answer!.expires_in ?? 0 };
  const said = words(res, answer?.error, answer?.error_description);
  if (/AADSTS(700016|90002)\b/.test(said)) throw failed(said, "mail_app_unknown");
  if (answer?.error === "invalid_client" || /AADSTS7000(215|222)\b/.test(said)) throw failed(said, "mail_app_secret");
  throw Object.assign(failed(said), { refused: res.status === 400 || res.status === 401, retryAfterS: retryAfter(res) });
}

const NO_MAILBOX = /^(ErrorInvalidUser|ErrorNonExistentMailbox|(Error)?MailboxNot(Enabled|Supported)ForRESTAPI|ErrorGroupIsUsedInNonGroupURI)$/;
/** What a refusal says about the mailbox. The code first: for the address of a group it is a 403 too, and that has nothing to do with permission. */
function about(status: number, code = "") {
  if (NO_MAILBOX.test(code)) return "missing";
  // Without a single permission it is a 401.
  if (code === "NoPermissionsInAccessToken" || (status === 403 && code !== "ErrorQuotaExceeded")) return "denied";
  return status === 404 ? "missing" : null;
}

/** Why Graph did not take a mail. For `mailFailure`, a refusal of this one mail or its address is the same as from a mail server. */
async function refusal(res: Response) {
  const { code, message } = ((await res.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null)?.error ?? {};
  const said = words(res, code, message);
  const mailbox = about(res.status, code);
  if (mailbox) return failed(said, mailbox === "denied" ? "mail_app_denied" : "mail_app_mailbox");
  if (res.status !== 400) return failed(said);
  return Object.assign(new Error(said), code === "ErrorInvalidRecipients" ? { code: "EENVELOPE", command: "RCPT TO", permanent: true } : { code: "EMESSAGE" });
}

/** What is in a token. Nothing when it cannot be read: Microsoft does not promise what one looks like. */
function claims(token: string): { oid?: string; roles?: string[] } {
  try {
    return JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString()) ?? {};
  } catch {
    return {};
  }
}

/** What came back on a question. */
interface Answer {
  status: number;
  /** Null: larger than allowed. */
  body: Buffer | null;
  code?: string;
  /** For the log. Without the words of Microsoft, because those can have an address in them. */
  said: string;
  retryAfterS?: number;
}

/** All of it, or null when it is larger than allowed. Nobody says beforehand how large it is, so count. */
async function whole(res: Response, atMost: number) {
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of res.body ?? []) {
    size += part.length;
    if (size > atMost) return null; // this also stops the download
    parts.push(part);
  }
  return Buffer.concat(parts);
}

/** Null when it is no JSON, such as a web page or half an answer. The error of JSON.parse has a piece of the text in it, so nobody gets that. */
function parsed(body: Buffer | null) {
  try {
    return JSON.parse(String(body));
  } catch {
    return null;
  }
}

/** For who reads, when there is no token. If Microsoft did not refuse the app, it is only too busy or not there. */
const noToken = ({ statusCode, code, message, cause, refused, retryAfterS }: HttpError & { refused?: boolean; retryAfterS?: number }) =>
  code === "mail_app_failed" && !refused
    ? new MailboxTrouble(502, "mailbox_unreachable", { cause: new Error(message), retryAfterS })
    : new MailboxTrouble(statusCode, code as MailboxTrouble["code"], { message, cause });

/** What an answer means for the mailbox as a whole. `counts`: nobody can tell whether it was the one mail that was asked for. */
function trouble({ status, code, said, retryAfterS }: Answer, counts = false) {
  const what = status === 401 ? "denied" : (about(status, code) ?? "unreachable");
  return new MailboxTrouble(what === "missing" ? 400 : 502, `mailbox_${what}`, { cause: new Error(said), retryAfterS, counts: counts && what === "unreachable" });
}

/** What it means for one mail or file. When it is about that one alone it is an ordinary error, and the next one can still work. A 200 is one that is too large. */
function fault(got: Answer) {
  const { status, code = "", said } = got;
  // Also a refusal that we do not know. The list did come, and a mail that stops everything would do so for ever.
  const itself = [200, 400, 405, 500].includes(status) || ([403, 404].includes(status) && /^Error(?!AccessDenied$)/.test(code));
  return itself && !NO_MAILBOX.test(code) ? new Error(said) : trouble(got, status !== 429);
}

export class GraphMail implements ReadsMail {
  private access: Access | null = null;
  private last: Promise<unknown> = Promise.resolve();
  /** Until the next start, once Microsoft has refused them. The header lines have the same, if they are there. */
  private withProperties = true;
  constructor(private sso: SsoService) {}

  /** With the sign-in settings as they are now, so a new secret counts at once. */
  private signIn(): Access {
    const cfg = this.sso.getConfig();
    if (!cfg.tenantId || !cfg.clientId || !cfg.clientSecret) throw new HttpError(400, "mail_needs_app");
    const app = JSON.stringify([cfg.tenantId, cfg.clientId, cfg.clientSecret]);
    if (this.access?.app === app && this.access.until > Date.now()) return this.access;
    const access: Access = {
      app,
      until: Infinity,
      token: askToken(cfg).then(({ token, seconds }) => {
        access.until = Date.now() + (seconds - RENEW_BEFORE_S) * 1000;
        return token;
      }),
    };
    access.token.catch(() => this.forget(access));
    return (this.access = access);
  }

  private forget(access: Access) {
    if (this.access === access) this.access = null;
  }

  /**
   * The only place where a token goes along. What the app may do is in it, so after one of these answers it gets another one
   * and one more try.
   */
  private async call(url: string, init: RequestInit & { headers: Record<string, string> }, renewAfter: number[]) {
    for (let first = true; ; first = false) {
      const access = this.signIn();
      const headers = { ...init.headers, authorization: `Bearer ${await access.token}`, "client-request-id": randomUUID(), "user-agent": "Rond" };
      const res = await fetch(url, { ...init, headers });
      if (!renewAfter.includes(res.status)) return res;
      this.forget(access);
      if (!first) return res;
      await res.body?.cancel();
    }
  }

  private async deliver(mailbox: string, { message, data }: MailMessage): Promise<SentMessageInfo> {
    // For a mail server nodemailer does this by itself. Exchange passes a bare line feed on, and then others refuse the mail.
    message!.newline = "\r\n";
    const body = (await message!.build()).toString("base64");
    // Somebody can have given permission a moment ago, so also after a 403.
    const res = await this.call(`${box(mailbox)}/sendMail`, { method: "POST", headers: { "content-type": "text/plain" }, body, signal: data.signal }, [401, 403]).catch((err: Error) =>
      Promise.reject(err instanceof HttpError ? err : failed(reason(err))),
    );
    if (res.status !== 202) throw await refusal(res);
    return { envelope: message!.getEnvelope(), messageId: message!.messageId() };
  }

  /** For nodemailer, which makes the message as it does for a mail server. */
  transport(mailbox: string): Transport {
    return {
      name: "graph",
      version: "1",
      supportsAbortSignal: true,
      send: (mail, callback) => {
        const { signal } = mail.data;
        const stop = () => callback(Object.assign(new Error("Microsoft took too long"), { code: "EABORT" }));
        signal?.addEventListener("abort", stop, { once: true });
        void this.deliver(mailbox, mail)
          .then((info) => callback(null, info), callback)
          .finally(() => signal?.removeEventListener("abort", stop));
      },
      verify: async () => !!(await this.signIn().token),
      close: () => undefined,
    };
  }

  /** What the Mail page needs for its commands. Always from a new token, which shows what the app may do now. */
  async app() {
    this.access = null;
    const { clientId } = this.sso.getConfig();
    const { oid, roles } = claims(await this.signIn().token);
    return { clientId, objectId: oid ?? null, everyMailbox: !!roles?.includes("Mail.Send") };
  }

  /** One question at a time. A program may ask a mailbox four things at once, and sending counts too. */
  private question(url: string, how: { text?: boolean; atMost?: number; minutes?: number } = {}) {
    const answer = this.last.then(() => this.ask(url, how));
    this.last = answer.then(() => null, () => null);
    return answer;
  }
  private async ask(url: string, { text = false, atMost = 5 * MB, minutes = 1 }): Promise<Answer> {
    const prefer = `IdType="ImmutableId"${text ? ', outlook.body-content-type="text"' : ""}`;
    try {
      const res = await this.call(url, { headers: { prefer }, redirect: "error", signal: AbortSignal.timeout(minutes * 60_000) }, [401]);
      const { status } = res;
      const good = status === 200;
      const body = await whole(res, good ? atMost : 65_536);
      const code = good ? undefined : parsed(body)?.error?.code;
      const wrong = good ? (body ? "not what was asked for" : "larger than allowed") : /^\w+$/.test(code) && code;
      const id = res.headers.get("request-id");
      const said = [`HTTP ${status}`, wrong, id && `request-id ${id}`].filter(Boolean).join(", ");
      return { status, body, code, said, retryAfterS: retryAfter(res) };
    } catch (err) {
      throw err instanceof HttpError ? noToken(err) : new MailboxTrouble(502, "mailbox_unreachable", { cause: new Error(reason(err as Error)), counts: true });
    }
  }
  /** A list, page by page. `end`: how the address of every page ends. `failed`: what it means when there is no answer. */
  private async *pages<T extends { id: string }>(url: string, end: string, failed: (got: Answer) => Error): AsyncGenerator<T[]> {
    for (let next = url, left = 1000; ; left--) {
      const got = await this.question(next);
      if (got.status !== 200 || !got.body) throw failed(got);
      const { value, "@odata.nextLink": link } = parsed(got.body) ?? {};
      if (!Array.isArray(value) || value.some((one) => typeof one?.id !== "string")) throw trouble(got, true);
      yield value;
      if (!link) return;
      // The token goes along, so only to the same place. And not for ever.
      const to = URL.parse(link);
      if (!left || !to?.href.startsWith(`${graphBase()}/`) || !to.pathname.endsWith(end)) throw trouble(got, true);
      next = to.href;
    }
  }

  async inbox(mailbox: string) {
    const got = await this.question(`${box(mailbox)}/mailFolders/inbox?$select=id,totalItemCount`);
    const total = parsed(got.body)?.totalItemCount;
    if (got.status !== 200 || typeof total !== "number") throw trouble(got);
    return { total };
  }

  list(mailbox: string, since: string, pageSize: number) {
    const from = `${since.slice(0, 19)}Z`; // the moments of Exchange are whole seconds
    // The field to sort by has to be in the filter too, or it is a 400.
    return this.pages<ListedMail>(`${box(mailbox)}/mailFolders/inbox/messages?$filter=receivedDateTime%20ge%20${from}&$orderby=receivedDateTime%20desc&$select=${IN_A_LIST}&$top=${pageSize}`, "/messages", trouble);
  }

  async read(mailbox: string, id: string): Promise<GraphMessage | null> {
    const url = `${box(mailbox)}/messages/${encodeURIComponent(id)}?$select=${OF_ONE_MAIL}`;
    const how = { text: true, atMost: 20 * MB };
    let got = await this.question(this.withProperties ? url + PROPERTIES : url, how);
    if (got.status === 400 && this.withProperties) {
      got = await this.question(url, how);
      this.withProperties = got.status !== 200;
    }
    if (got.status === 404 && got.code === "ErrorItemNotFound") return null;
    if (got.status !== 200 || !got.body) throw fault(got);
    const mail = parsed(got.body);
    if (typeof mail?.id !== "string") throw trouble(got, true);
    return mail;
  }

  /** Always ask: `hasAttachments` of a mail is false for a picture that somebody pasted. */
  async files(mailbox: string, id: string) {
    const all: ListedFile[] = [];
    // Without $select the files themselves are in the list.
    for await (const page of this.pages<ListedFile>(`${box(mailbox)}/messages/${encodeURIComponent(id)}/attachments?$select=id,name,contentType,size,isInline`, "/attachments", fault)) all.push(...page);
    return all;
  }

  async file(mailbox: string, id: string, fileId: string, atMost: number) {
    const got = await this.question(`${box(mailbox)}/messages/${encodeURIComponent(id)}/attachments/${encodeURIComponent(fileId)}/$value`, { atMost, minutes: 10 });
    if (got.status !== 200) throw fault(got);
    return got.body;
  }

  /** What somebody allowed in Entra. For that Exchange cannot say which mailboxes. */
  async opensAll() {
    try {
      const { roles } = claims(await this.signIn().token);
      return (Array.isArray(roles) ? roles : []).filter((role) => /^(Mail|Mail-Advanced|MailboxItem)\./.test(role) && role !== "Mail.Send");
    } catch (err) {
      throw noToken(err as HttpError);
    }
  }

  async opens(address: string) {
    const got = await this.question(`${box(address)}/mailFolders/inbox?$select=id`);
    if (got.status === 200) return true;
    const mailbox = about(got.status, got.code);
    if (!mailbox) throw trouble(got);
    return mailbox === "denied" ? false : null;
  }
}

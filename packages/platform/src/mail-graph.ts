import type { MailMessage, SentMessageInfo, Transport } from "nodemailer";
import { graphBase } from "./backup/targets/onedrive.js";
import { HttpError } from "./context.js";
import { reason } from "./mail.js";
import { authority, type SsoConfig, type SsoService } from "./sso.js";

/**
 * Mail through Microsoft Graph, as the app that people sign in with: no mail server and no password. That app may only use
 * the mailbox that an administrator of Microsoft 365 opens for it.
 * https://learn.microsoft.com/graph/api/user-sendmail and https://learn.microsoft.com/exchange/permissions-exo/application-rbac
 */

/** An access token is good for about an hour. This long before the end we ask for another one. */
const RENEW_BEFORE_S = 5 * 60;

interface Access {
  /** Tenant, app and secret that it is for. */
  app: string;
  /** Also while Microsoft still has to answer, so whoever needs one meanwhile waits for the same. */
  token: Promise<string>;
  until: number;
}

/** With a code, there is a text that says what to do; what Microsoft said is then only for the log. */
const failed = (said: string, code?: string) => (code ? Object.assign(new HttpError(502, code), { cause: new Error(said) }) : new HttpError(502, "mail_app_failed", said));

const ask = (url: string, init: RequestInit) => fetch(url, init).catch((err: Error) => Promise.reject(failed(reason(err))));

/** What Microsoft said, without the numbers at the end that only its helpdesk can use. */
const words = (res: Response, code?: string, text = "") => [code ?? `HTTP ${res.status}`, text.split(/\s+Trace ID:/)[0]].filter(Boolean).join(": ");

async function askToken({ tenantId, clientId, clientSecret }: Readonly<SsoConfig>) {
  const res = await ask(`${authority()}/${tenantId}/oauth2/v2.0/token`, {
    method: "POST",
    body: new URLSearchParams({ grant_type: "client_credentials", client_id: clientId, client_secret: clientSecret, scope: "https://graph.microsoft.com/.default" }),
    signal: AbortSignal.timeout(15_000),
  });
  const answer = (await res.json().catch(() => null)) as { access_token?: string; expires_in?: number; error?: string; error_description?: string } | null;
  // Anything else than these characters cannot be sent, and `fetch` would put the whole token in its error.
  if (/^[\w.~+/-]+=*$/.test(answer?.access_token ?? "")) return { token: answer!.access_token!, seconds: answer!.expires_in ?? 0 };
  const said = words(res, answer?.error, answer?.error_description);
  if (/AADSTS(700016|90002)\b/.test(said)) throw failed(said, "mail_app_unknown");
  if (answer?.error === "invalid_client" || /AADSTS7000(215|222)\b/.test(said)) throw failed(said, "mail_app_secret");
  throw failed(said);
}

/** Why Graph did not take a mail. For `mailFailure`, a refusal of this one mail or its address is the same as from a mail server. */
async function refusal(res: Response) {
  const { code, message } = ((await res.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null)?.error ?? {};
  const said = words(res, code, message);
  // Without a single permission it is a 401.
  if (res.status === 403 || code === "NoPermissionsInAccessToken") return failed(said, "mail_app_denied");
  if (res.status === 404 || /^(ErrorInvalidUser|ErrorNonExistentMailbox|MailboxNotEnabledForRESTAPI)$/.test(code ?? "")) return failed(said, "mail_app_mailbox");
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

export class GraphMail {
  private access: Access | null = null;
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

  private async deliver(mailbox: string, { message, data }: MailMessage): Promise<SentMessageInfo> {
    // For a mail server nodemailer does this by itself. Exchange passes a bare line feed on, and then others refuse the mail.
    message!.newline = "\r\n";
    const body = (await message!.build()).toString("base64");
    for (let first = true; ; first = false) {
      const access = this.signIn();
      const res = await ask(`${graphBase()}/users/${encodeURIComponent(mailbox)}/sendMail`, {
        method: "POST",
        headers: { authorization: `Bearer ${await access.token}`, "content-type": "text/plain" },
        body,
        signal: data.signal,
      });
      if (res.status === 202) return { envelope: message!.getEnvelope(), messageId: message!.messageId() };
      const refused = await refusal(res);
      if (res.status !== 401 && res.status !== 403) throw refused;
      // What the app may do is in its token, so when somebody has just given permission it needs another one.
      this.forget(access);
      if (!first) throw refused;
    }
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
}

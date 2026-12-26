import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { Mail } from "nodemailer";
import type SMTPPool from "nodemailer/lib/smtp-pool/index.js";
import * as z from "zod";
import type { PlatformContext } from "./context.js";
import { HttpError, saveRoute } from "./context.js";
import type { GraphMail } from "./mail-graph.js";

const KEY = "mail";
const MASK = "********";
/** One mail gets this long, however busy the mail server keeps the connection. In the background it can be longer: see `open`. */
const SEND_TIMEOUT_MS = 30_000;

const fields = z.object({
  enabled: z.boolean().default(false),
  /** microsoft: from `mailbox` in Microsoft 365. Server, sign-in, `fromAddress` and DKIM are not used then, but they stay for who goes back. */
  via: z.enum(["smtp", "microsoft"]).default("smtp"),
  mailbox: z.string().trim().default(""),
  host: z.string().trim().default(""),
  port: z.number().int().min(1).max(65535).default(587),
  /** starttls: plain connect then upgrade (587). tls: implicit TLS (465). none: no encryption (lab only). */
  security: z.enum(["starttls", "tls", "none"]).default("starttls"),
  minTlsVersion: z.enum(["TLSv1.2", "TLSv1.3"]).default("TLSv1.2"),
  verifyCertificate: z.boolean().default(true),
  auth: z
    .object({
      method: z.enum(["none", "password", "oauth2"]).default("password"),
      username: z.string().default(""),
      password: z.string().default(""),
      oauth2ClientId: z.string().default(""),
      oauth2ClientSecret: z.string().default(""),
      oauth2RefreshToken: z.string().default(""),
      oauth2TokenUrl: z.string().default(""),
    })
    .default({ method: "password", username: "", password: "", oauth2ClientId: "", oauth2ClientSecret: "", oauth2RefreshToken: "", oauth2TokenUrl: "" }),
  fromName: z.string().default("Rond"),
  fromAddress: z.string().default(""),
  replyTo: z.string().default(""),
  dkim: z
    .object({ enabled: z.boolean().default(false), domain: z.string().default(""), selector: z.string().default(""), privateKey: z.string().default("") })
    .default({ enabled: false, domain: "", selector: "", privateKey: "" }),
  /** Recipients for system alerts (backup failures, node offline, updates). */
  alertRecipients: z.array(z.email()).default([]),
});
export const mailConfigSchema = fields.refine((cfg) => cfg.via === "smtp" || z.email().safeParse(cfg.mailbox).success, { path: ["mailbox"], message: "mail_needs_mailbox" });
export type MailConfig = z.infer<typeof mailConfigSchema>;

export interface MailMessage {
  to: string | string[];
  subject: string;
  text: string;
  html?: string;
  headers?: Record<string, string>;
  /** For a mail that can be tried again. With the same id and date every time, mail systems recognise a second copy. */
  id?: string;
  date?: Date;
  /** Instead of the address in the settings. */
  replyTo?: string;
  /** The Message-ID of the mail that this one answers, and of those before it. Then a mail program puts them together. */
  inReplyTo?: string;
  references?: string;
}
export type MailConnection = Awaited<ReturnType<MailService["open"]>>;

/**
 * Why sending failed, for who wants to try again:
 * - address: this address does not exist or takes no mail, so trying again is no use
 * - mail: this mail was refused, but later it can work
 * - server: the mail server is not there, too slow or does not let us in, so the next mail will run into the same
 */
export function mailFailure(err: unknown): "address" | "mail" | "server" {
  const { code, command, responseCode, permanent, response = "" } = err as { code?: string; command?: string; responseCode?: number; permanent?: boolean; response?: string };
  if ((code !== "EENVELOPE" && code !== "EMESSAGE") || responseCode === 421) return "server";
  // Refused because of us, such as "relay access denied" or "sender rejected": an administrator can still do something about that.
  const aboutUs = /\b5\.7\.\d|relay|authenticat|sender/i.test(response);
  return command === "RCPT TO" && permanent && !aboutUs ? "address" : "mail";
}

/** Why sending failed, for the screen: a code that there is a text for, or else what the mail server or Microsoft said. EABORT is our own time limit. */
export const mailError = ({ code, message }: Error & { code?: string }) => (code === "EABORT" ? "mail_timeout" : message);

/** What `fetch` ran into. On its own it only says "fetch failed", and without a connection the cause can be a code only. */
export const reason = ({ message, cause }: Error) => (cause as Error | undefined)?.message || (cause as { code?: string } | undefined)?.code || message;

/** Where it is, and the way of signing in that sends it to a server. The key for DKIM never leaves. */
const SECRET_FIELDS = [
  ["auth", "password", "password"],
  ["auth", "oauth2ClientSecret", "oauth2"],
  ["auth", "oauth2RefreshToken", "oauth2"],
  ["dkim", "privateKey", null],
] as const;

export class MailService {
  private whenRepaired: (() => void)[] = [];
  /** Goes up with every save, so an open connection knows when it is outdated. */
  private saves = 0;
  /** The access token of the last sign-in with OAuth 2.0. One is good for about an hour. */
  private access: { signIn: string; token: string; expires: number } | null = null;
  constructor(private ctx: PlatformContext, readonly graph: GraphMail) {}

  /** For who has mail waiting, or reads what comes in: it may work now. */
  onRepaired(callback: () => void) {
    this.whenRepaired.push(callback);
  }
  /** Somebody saved other settings, here or for Microsoft, or a test mail arrived. */
  repaired() {
    for (const callback of this.whenRepaired) callback();
  }

  get isEnabled() {
    return this.ctx.settings.get<{ enabled?: boolean }>(KEY, {}).enabled === true;
  }

  getConfig(): MailConfig {
    const cfg = mailConfigSchema.parse(this.ctx.settings.get(KEY, {}));
    for (const [a, b] of SECRET_FIELDS) (cfg[a] as Record<string, string>)[b] = this.ctx.secrets.decrypt((cfg[a] as Record<string, string>)[b]!);
    return cfg;
  }

  /** Config safe to send to the browser: secrets replaced by a mask when set. */
  getPublicConfig() {
    const cfg = this.getConfig();
    for (const [a, b] of SECRET_FIELDS) {
      const o = cfg[a] as Record<string, string>;
      o[b] = o[b] ? MASK : "";
    }
    return cfg;
  }

  /** A field that is not there stays as it is. */
  saveConfig(input: unknown) {
    const next = this.merge({ ...this.getPublicConfig(), ...(input as object) });
    for (const [a, b] of SECRET_FIELDS) {
      const o = next[a] as Record<string, string>;
      o[b] = o[b] ? this.ctx.secrets.encrypt(o[b]!) : "";
    }
    this.ctx.settings.set(KEY, next);
    this.saves++;
  }

  private async transport(cfg: MailConfig, timeoutMs = SEND_TIMEOUT_MS): Promise<Mail> {
    const { default: nodemailer } = await import("nodemailer"); // only when it is used: large
    if (cfg.via === "microsoft") return nodemailer.createTransport(this.graph.transport(cfg.mailbox));
    if (!cfg.host) throw new HttpError(400, "mail_not_configured");
    const opts: SMTPPool.Options = {
      pool: true,
      maxConnections: 1,
      host: cfg.host,
      port: cfg.port,
      secure: cfg.security === "tls",
      requireTLS: cfg.security === "starttls",
      ignoreTLS: cfg.security === "none",
      tls: { minVersion: cfg.minTlsVersion, rejectUnauthorized: cfg.verifyCertificate, servername: cfg.host },
      connectionTimeout: 15_000,
      greetingTimeout: 15_000,
      socketTimeout: timeoutMs,
      // nodemailer 11.1.0 can take minutes to read one long line, and meanwhile nobody gets an answer from us (GHSA-6jq5-7362-344c). Not needed any more from 11.2.0 on.
      maxResponseSize: 16_384,
    };
    if (cfg.auth.method === "password" && cfg.auth.username) {
      opts.auth = { user: cfg.auth.username, pass: cfg.auth.password };
    } else if (cfg.auth.method === "oauth2") {
      opts.auth = {
        type: "OAuth2",
        user: cfg.auth.username,
        provisionCallback: (_user, renew, done) =>
          void this.accessToken(cfg.auth, renew).then(
            ({ token, expires }) => done(null, token, expires),
            (err: Error) => done(new Error(`OAuth 2.0: ${reason(err)}`)),
          ),
      };
    }
    if (cfg.dkim.enabled && cfg.dkim.privateKey) {
      opts.dkim = { domainName: cfg.dkim.domain, keySelector: cfg.dkim.selector, privateKey: cfg.dkim.privateKey };
    }
    return nodemailer.createTransport(opts);
  }

  /**
   * An access token for this sign-in (OAuth 2.0). nodemailer can ask for one too, but it throws away the refresh token in
   * the answer. Microsoft gives a new one every time, and each ends after 90 days. `renew`: not the one we have.
   */
  private async accessToken(auth: MailConfig["auth"], renew: boolean) {
    const signIn = () => JSON.stringify([auth.oauth2TokenUrl, auth.oauth2ClientId, auth.oauth2ClientSecret, auth.oauth2RefreshToken]);
    if (!renew && this.access?.signIn === signIn() && this.access.expires > Date.now() + 60_000) return this.access;
    const used = auth.oauth2RefreshToken;
    const res = await fetch(auth.oauth2TokenUrl || "https://accounts.google.com/o/oauth2/token", {
      method: "POST",
      body: new URLSearchParams({ grant_type: "refresh_token", client_id: auth.oauth2ClientId, client_secret: auth.oauth2ClientSecret, refresh_token: used }),
      signal: AbortSignal.timeout(15_000),
    });
    const answer = (await res.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; expires_in?: number; error?: string; error_description?: string };
    if (!answer.access_token) throw new Error([answer.error ?? `HTTP ${res.status}`, answer.error_description].filter(Boolean).join(": "));
    if (answer.refresh_token) {
      auth.oauth2RefreshToken = answer.refresh_token; // for the next connection with these settings
      this.replaceRefreshToken(used, answer.refresh_token);
    }
    return (this.access = { signIn: signIn(), token: answer.access_token, expires: Date.now() + (answer.expires_in ?? 0) * 1000 });
  }

  /** Only when the old one is still in the settings: somebody can have saved another one meanwhile, or is trying one out. */
  private replaceRefreshToken(old: string, next: string) {
    try {
      if (this.getConfig().auth.oauth2RefreshToken !== old) return;
      const stored = this.ctx.settings.get<Pick<MailConfig, "auth"> | null>(KEY, null)!;
      stored.auth.oauth2RefreshToken = this.ctx.secrets.encrypt(next);
      this.ctx.settings.set(KEY, stored);
    } catch (err) {
      // The old one still works, and this can be the mail that says that the disk is full.
      this.ctx.log.warn({ err }, "the new refresh token for mail was not saved");
    }
  }

  /** A mail server can refuse an access token before its time, for example when the rights of the account have changed. */
  private readonly forgetRefused = (err: Error & { code?: string }): never => {
    if (err.code === "EAUTH") this.access = null;
    throw err;
  };

  /**
   * For several mails, one after the other: they share a connection, also after one that is refused. Close it after the
   * last, or when it is `outdated`: somebody has saved other settings.
   */
  async open(timeoutMs = SEND_TIMEOUT_MS, cfg = this.getConfig()) {
    if (!cfg.enabled) throw new HttpError(400, "mail_disabled");
    const { saves } = this;
    const isOutdated = () => this.saves !== saves;
    const t = await this.transport(cfg, timeoutMs);
    const from = { name: cfg.fromName, address: cfg.via === "microsoft" ? cfg.mailbox : cfg.fromAddress || cfg.auth.username };
    return {
      get outdated() {
        return isOutdated();
      },
      // Every id has the same form. So when a mail comes back, whoever reads the mailbox sees that it was one of ours.
      send: ({ id = randomUUID().replaceAll("-", ""), replyTo = cfg.replyTo || undefined, ...msg }: MailMessage) =>
        t.sendMail({ from, replyTo, signal: AbortSignal.timeout(timeoutMs), messageId: `<${id}@${from.address.split("@").pop()}>`, ...msg }).catch(this.forgetRefused),
      close: () => t.close(),
    };
  }

  async send(msg: MailMessage, cfg = this.getConfig()) {
    const connection = await this.open(undefined, cfg);
    try {
      return await connection.send(msg);
    } finally {
      connection.close();
    }
  }

  /** Sends to the configured alert recipients; never throws (alerts must not break callers). Gives whether it went. */
  async alert(subject: string, text: string) {
    try {
      const cfg = this.getConfig();
      if (!cfg.enabled || cfg.alertRecipients.length === 0) return false;
      await this.send({ to: cfg.alertRecipients, subject: `[${this.ctx.config.app.name}] ${subject}`, text: `${text}\n\nHost: ${this.ctx.config.hostname}` }, cfg);
      return true;
    } catch (err) {
      this.ctx.log.warn({ err }, "failed to send alert mail");
      return false;
    }
  }

  async verify(cfg: MailConfig) {
    const t = await this.transport(cfg);
    try {
      await t.verify().catch(this.forgetRefused);
    } finally {
      t.close();
    }
  }

  /**
   * What the form has, with the stored secrets where it has a mask. Those only go to the server that they were saved for:
   * whoever finds the browser of an administrator open could have them sent to a server of his own.
   */
  merge(input: unknown): MailConfig {
    const next = mailConfigSchema.parse(input);
    const current = this.getConfig();
    const moved = next.host !== current.host || next.port !== current.port || next.security !== current.security;
    for (const [a, b, method] of SECRET_FIELDS) {
      const o = next[a] as Record<string, string>;
      if (o[b] !== MASK) continue;
      const elsewhere = method && (moved || (method === "oauth2" && next.auth.oauth2TokenUrl !== current.auth.oauth2TokenUrl));
      if (elsewhere && next.via === "smtp" && next.auth.method === method) throw new HttpError(400, "secret_needed");
      o[b] = elsewhere ? "" : (current[a] as Record<string, string>)[b]!;
    }
    return next;
  }
}

export function registerMail(app: FastifyInstance, ctx: PlatformContext, mail: MailService) {
  app.get("/api/settings/mail", async () => mail.getPublicConfig());
  saveRoute(app, "/api/settings/mail", async (req) => {
    mail.saveConfig(req.body);
    mail.repaired();
    return mail.getPublicConfig();
  });
  app.get("/api/settings/mail/microsoft", () => mail.graph.app());
  app.post("/api/settings/mail/verify", async (req) => {
    const { config } = (req.body ?? {}) as { config?: unknown };
    const cfg = config ? mail.merge(config) : mail.getConfig();
    try {
      await mail.verify(cfg);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
  });
  app.post("/api/settings/mail/test", async (req) => {
    const body = z.object({ to: z.email(), config: z.unknown().optional() }).parse(req.body);
    const cfg = body.config ? mail.merge(body.config) : mail.getConfig();
    try {
      const info = await mail.send(
        {
          to: body.to,
          subject: `${ctx.config.app.name}: test mail`,
          text: `This is a test mail from ${ctx.config.app.name} on ${ctx.config.hostname}.\nDit is een proefmail van ${ctx.config.app.name} op ${ctx.config.hostname}.`,
        },
        { ...cfg, enabled: true },
      );
      mail.repaired();
      return { ok: true, messageId: info.messageId, response: info.response };
    } catch (err) {
      ctx.log.info({ err }, "test mail not sent"); // with what is behind a code
      return { ok: false, error: mailError(err as Error) };
    }
  });
}

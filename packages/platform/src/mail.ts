import type { FastifyInstance } from "fastify";
import type SMTPPool from "nodemailer/lib/smtp-pool/index.js";
import * as z from "zod";
import type { PlatformContext } from "./context.js";
import { HttpError } from "./context.js";

const KEY = "mail";
const MASK = "********";
/** One mail gets this long, however busy the mail server keeps the connection. In the background it can be longer: see `open`. */
const SEND_TIMEOUT_MS = 30_000;

export const mailConfigSchema = z.object({
  enabled: z.boolean().default(false),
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

const SECRET_FIELDS = [
  ["auth", "password"],
  ["auth", "oauth2ClientSecret"],
  ["auth", "oauth2RefreshToken"],
  ["dkim", "privateKey"],
] as const;

export class MailService {
  constructor(private ctx: PlatformContext) {}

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

  saveConfig(input: unknown) {
    const next = mailConfigSchema.parse(input);
    const current = this.getConfig();
    for (const [a, b] of SECRET_FIELDS) {
      const o = next[a] as Record<string, string>;
      const value = o[b] === MASK ? (current[a] as Record<string, string>)[b]! : o[b]!;
      o[b] = value ? this.ctx.secrets.encrypt(value) : "";
    }
    this.ctx.settings.set(KEY, next);
  }

  private async transport(cfg: MailConfig, timeoutMs = SEND_TIMEOUT_MS) {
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
    };
    if (cfg.auth.method === "password" && cfg.auth.username) {
      opts.auth = { user: cfg.auth.username, pass: cfg.auth.password };
    } else if (cfg.auth.method === "oauth2") {
      opts.auth = {
        type: "OAuth2",
        user: cfg.auth.username,
        clientId: cfg.auth.oauth2ClientId,
        clientSecret: cfg.auth.oauth2ClientSecret,
        refreshToken: cfg.auth.oauth2RefreshToken,
        accessUrl: cfg.auth.oauth2TokenUrl || undefined,
      };
    }
    if (cfg.dkim.enabled && cfg.dkim.privateKey) {
      opts.dkim = { domainName: cfg.dkim.domain, keySelector: cfg.dkim.selector, privateKey: cfg.dkim.privateKey };
    }
    const { default: nodemailer } = await import("nodemailer"); // only when it is used: large
    return nodemailer.createTransport(opts);
  }

  /**
   * For several mails, one after the other: they share a connection, also after one that is refused. Close it after the
   * last, or when it is `outdated`: somebody has saved other settings.
   */
  async open(timeoutMs = SEND_TIMEOUT_MS, cfg = this.getConfig()) {
    if (!cfg.enabled) throw new HttpError(400, "mail_disabled");
    const stored = () => JSON.stringify(this.ctx.settings.get(KEY, {}));
    const openedWith = stored();
    const t = await this.transport(cfg, timeoutMs);
    const from = { name: cfg.fromName, address: cfg.fromAddress || cfg.auth.username };
    return {
      get outdated() {
        return stored() !== openedWith;
      },
      send: ({ id, ...msg }: MailMessage) =>
        t.sendMail({ from, replyTo: cfg.replyTo || undefined, signal: AbortSignal.timeout(timeoutMs), messageId: id && `<${id}@${from.address.split("@").pop()}>`, ...msg }),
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

  /** Sends to the configured alert recipients; never throws (alerts must not break callers). */
  async alert(subject: string, text: string) {
    try {
      const cfg = this.getConfig();
      if (!cfg.enabled || cfg.alertRecipients.length === 0) return;
      await this.send({ to: cfg.alertRecipients, subject: `[${this.ctx.config.app.name}] ${subject}`, text: `${text}\n\nHost: ${this.ctx.config.hostname}` }, cfg);
    } catch (err) {
      this.ctx.log.warn({ err }, "failed to send alert mail");
    }
  }

  async verify(input?: unknown) {
    const cfg = input ? this.merge(input) : this.getConfig();
    const t = await this.transport(cfg);
    try {
      await t.verify();
    } finally {
      t.close();
    }
  }

  /** Merge unsaved form input with stored secrets (so "test" works before saving). */
  merge(input: unknown): MailConfig {
    const next = mailConfigSchema.parse(input);
    const current = this.getConfig();
    for (const [a, b] of SECRET_FIELDS) {
      const o = next[a] as Record<string, string>;
      if (o[b] === MASK) o[b] = (current[a] as Record<string, string>)[b]!;
    }
    return next;
  }
}

export function registerMail(app: FastifyInstance, ctx: PlatformContext, mail: MailService) {
  app.get("/api/settings/mail", async () => mail.getPublicConfig());
  app.put("/api/settings/mail", async (req) => {
    mail.saveConfig(req.body);
    return mail.getPublicConfig();
  });
  app.post("/api/settings/mail/verify", async (req) => {
    try {
      await mail.verify((req.body as { config?: unknown })?.config);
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
          subject: `${ctx.config.app.name}: test email`,
          text: `This is a test email from ${ctx.config.app.name} on ${ctx.config.hostname}.\nDit is een testmail van ${ctx.config.app.name} op ${ctx.config.hostname}.`,
        },
        { ...cfg, enabled: true },
      );
      return { ok: true, messageId: info.messageId, response: info.response };
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
  });
}

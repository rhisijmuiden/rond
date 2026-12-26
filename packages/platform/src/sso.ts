import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import * as oidc from "openid-client";
import * as z from "zod";
import type { PlatformContext } from "./context.js";
import { HttpError, cookieName, saveRoute } from "./context.js";
import { keepAnAdmin } from "./roles.js";
import { oneLine } from "./text.js";

/**
 * Single sign-on with Microsoft Entra ID (Office 365) over OpenID Connect:
 * authorization code flow with PKCE, a confidential client (client secret),
 * id_token signature/issuer/audience/nonce checked by openid-client.
 * Local accounts keep working next to it as a fallback.
 */

const KEY = "sso";
const MASK = "********";
const FLOW_COOKIE = "rond_sso_flow";
const FLOW_TTL_MS = 10 * 60 * 1000;
export const SSO_CALLBACK_PATH = "/api/auth/sso/callback";
export const SSO_PUBLIC_PATHS = ["/api/auth/sso/login", SSO_CALLBACK_PATH];

/** Base URL of the Microsoft identity platform (overridable for tests or sovereign clouds). */
export const authority = () => (process.env.ROND_SSO_AUTHORITY ?? "https://login.microsoftonline.com").replace(/\/+$/, "");

/** Lower case, without the "@" people tend to type in front of a domain. */
const domain = z
  .string()
  .trim()
  .toLowerCase()
  .transform((v) => v.replace(/^@/, ""));
const DOMAIN = /^(?=.{3,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/;

/** The origin of the public URL; Microsoft only accepts https redirect addresses, except for localhost. */
function normalizePublicUrl(v: string): string | null {
  if (!v) return "";
  if (!URL.canParse(v)) return null;
  const u = new URL(v);
  const local = u.protocol === "http:" && ["localhost", "127.0.0.1"].includes(u.hostname);
  if ((u.protocol !== "https:" && !local) || u.pathname !== "/" || u.search || u.hash || u.username || u.password) return null;
  return u.origin;
}

export const ssoConfigSchema = z.object({
  enabled: z.boolean().default(false),
  /** Directory (tenant) ID, a GUID. Multi-tenant endpoints (common, organizations) are not allowed. */
  tenantId: z
    .string()
    .trim()
    .toLowerCase()
    .default("")
    .refine((v) => v === "" || /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v), { message: "tenant_id_guid" }),
  clientId: z.string().trim().toLowerCase().default(""),
  clientSecret: z.string().default(""),
  /** Public base URL of this app (e.g. https://rond.example.com), without a path. */
  publicUrl: z
    .string()
    .trim()
    .default("")
    .transform((v, c) => {
      const url = normalizePublicUrl(v);
      if (url === null) c.addIssue({ code: "custom", message: "public_url_invalid" });
      return url ?? "";
    }),
  /** Text on the login button. Empty: "Sign in with Microsoft". */
  buttonLabel: z.string().trim().max(60).default(""),
  /** Only sign-in names in these domains get in. */
  allowedDomains: z
    .array(domain)
    .default([])
    .transform((l) => [...new Set(l.filter(Boolean))])
    .refine((l) => l.every((d) => DOMAIN.test(d)), { message: "domain_invalid" }),
});
export type SsoConfig = z.infer<typeof ssoConfigSchema>;

export interface SsoClaims {
  oid: string;
  tid?: string;
  preferred_username?: string;
  /** Not verified by Microsoft: only shown as contact address, never used to decide who gets in. */
  email?: string;
  upn?: string;
  name?: string;
  /** Who signed the user in; for guests another tenant than ours. Often absent. */
  idp?: string;
  /** Optional claim: 0 = member, 1 = guest. */
  acct?: number;
  /** Object IDs of the user's Entra groups (when the app registration emits the groups claim). */
  groups?: string[];
}

const isGuest = (c: SsoClaims) =>
  [c.preferred_username, c.upn].some((n) => /#ext#/i.test(n ?? "")) || c.acct === 1 || (!!c.idp && !!c.tid && !c.idp.toLowerCase().includes(c.tid.toLowerCase()));

type Resolved = { ok: true; userId: number } | { ok: false; error: string };

const isComplete = (c: SsoConfig) => !!c.tenantId && !!c.clientId && !!c.clientSecret && !!c.publicUrl && c.allowedDomains.length > 0;

export class SsoService {
  private cache: { key: string; config: oidc.Configuration; at: number } | null = null;
  private config: Readonly<SsoConfig> | null = null;
  /** Somebody saved the settings. */
  onSave?: () => void;
  constructor(private ctx: PlatformContext) {}

  /** Kept in memory (every page asks for it); `saveConfig` is the only way to change it. */
  getConfig(): Readonly<SsoConfig> {
    if (!this.config) {
      const cfg = ssoConfigSchema.parse(this.ctx.settings.get(KEY, {}));
      this.config = Object.freeze({ ...cfg, clientSecret: this.ctx.secrets.decrypt(cfg.clientSecret) });
    }
    return this.config;
  }

  getPublicConfig() {
    const cfg = this.getConfig();
    return { ...cfg, clientSecret: cfg.clientSecret ? MASK : "" };
  }

  /** Form input merged with the stored secret (the browser only ever sees the mask). */
  merge(input: unknown): SsoConfig {
    const next = ssoConfigSchema.parse(input);
    if (next.clientSecret === MASK) next.clientSecret = this.getConfig().clientSecret;
    return next;
  }

  /** A field that is not there stays as it is. */
  saveConfig(input: unknown) {
    const next = this.merge({ ...this.getPublicConfig(), ...(input as object) });
    if (next.enabled && !isComplete(next)) throw new HttpError(400, "sso_incomplete");
    if (this.isEnabled() && !next.enabled) keepAnAdmin(this.ctx.db, false);
    this.ctx.settings.set(KEY, { ...next, clientSecret: next.clientSecret ? this.ctx.secrets.encrypt(next.clientSecret) : "" });
    this.config = null;
    this.cache = null;
  }

  isEnabled() {
    const c = this.getConfig();
    return c.enabled && isComplete(c);
  }

  /** True when `address` (user@domain) is in one of the allowed domains. No domains set up: nobody. */
  domainAllowed(address: string, cfg = this.getConfig()) {
    const m = /^[^@\s]+@([^@\s]+)$/.exec(address.trim().toLowerCase());
    return !!m && cfg.allowedDomains.includes(m[1]!);
  }

  issuerUrl(cfg: SsoConfig) {
    return new URL(`${authority()}/${encodeURIComponent(cfg.tenantId)}/v2.0`);
  }

  async client(cfg = this.getConfig(), fresh = false): Promise<oidc.Configuration> {
    const key = JSON.stringify([cfg.tenantId, cfg.clientId, cfg.clientSecret, authority()]);
    if (!fresh && this.cache && this.cache.key === key && Date.now() - this.cache.at < 60 * 60 * 1000) return this.cache.config;
    const insecure = this.issuerUrl(cfg).protocol === "http:";
    const config = await oidc.discovery(this.issuerUrl(cfg), cfg.clientId, cfg.clientSecret, oidc.ClientSecretPost(cfg.clientSecret), {
      execute: insecure ? [oidc.allowInsecureRequests] : [],
    });
    if (!fresh) this.cache = { key, config, at: Date.now() };
    return config;
  }

  redirectUri(req: FastifyRequest, cfg = this.getConfig()) {
    // Without a public URL sign-in is off; the address of this request is then only a hint on the settings page.
    return `${cfg.publicUrl || `${req.protocol}://${req.host}`}${SSO_CALLBACK_PATH}`;
  }

  /**
   * Checks tenant, client ID and secret without a user: OIDC discovery plus a
   * client-credentials token request (Entra rejects a wrong secret there).
   */
  async test(cfg: SsoConfig) {
    if (!cfg.tenantId || !cfg.clientId || !cfg.clientSecret) throw new HttpError(400, "sso_incomplete"); // works before the rest is filled in
    const config = await this.client(cfg, true);
    await oidc.clientCredentialsGrant(config, { scope: "https://graph.microsoft.com/.default" });
    return { issuer: config.serverMetadata().issuer };
  }

  /**
   * Finds, links or creates the account for a verified Microsoft identity. `language` is for new accounts.
   * Everybody new is a customer; an address an admin added up front keeps its roles.
   */
  resolveUser(claims: SsoClaims, cfg = this.getConfig(), language: "en" | "nl" = "en"): Resolved {
    const db = this.ctx.db;
    const login = (claims.preferred_username ?? claims.upn ?? "").trim().toLowerCase();
    if (!claims.oid || !claims.tid || !login) return { ok: false, error: "missing_claims" };
    if (claims.tid.toLowerCase() !== cfg.tenantId) return { ok: false, error: "token_invalid" };
    if (isGuest(claims)) return { ok: false, error: "guest_not_allowed" };
    if (!this.domainAllowed(login, cfg)) return { ok: false, error: "domain_not_allowed" };
    const externalId = `${claims.tid.toLowerCase()}:${claims.oid}`;
    const email = (claims.email ?? login).trim().toLowerCase() || login;
    const name = oneLine(claims.name ?? "") || null;

    const find = (column: "external_id" | "username", value: string) =>
      db.prepare(`SELECT id, auth_provider, external_id FROM users WHERE ${column} = ?`).get(value) as
        | { id: number; auth_provider: string; external_id: string | null }
        | undefined;
    // The Microsoft id decides. Someone new may get the account an admin added up front for this sign-in name, if nobody
    // has it yet; local accounts are never taken over.
    const linked = find("external_id", externalId);
    const user = linked ?? find("username", login);
    if (!user) {
      const r = db
        .prepare("INSERT INTO users (username, password_hash, display_name, email, language, auth_provider, external_id) VALUES (?, '!', ?, ?, ?, 'entra', ?)")
        .run(login, name, email, language, externalId);
      this.ctx.log.info({ username: login }, "created account from Microsoft sign-in");
      return { ok: true, userId: Number(r.lastInsertRowid) };
    }
    if (!linked && (user.auth_provider !== "entra" || user.external_id)) return { ok: false, error: "account_conflict" };
    db.prepare("UPDATE users SET external_id = ?, display_name = COALESCE(?, display_name), email = ? WHERE id = ?").run(externalId, name, email, user.id);
    return { ok: true, userId: user.id };
  }

  /** Whose address this is. `id: null`: nobody has it, but `addPerson` may make the account. null: Rond cannot tell. */
  whoHas(address: string): { id: number | null } | null {
    // Plain ASCII only: the Kelvin sign in small letters is an ordinary k, and then a look-alike is one of us.
    if (!/^[!-?A-~]+@[!-?A-~]+$/.test(address) || !this.domainAllowed(address)) return null;
    const { db } = this.ctx;
    // Local accounts do not count: anybody can put any address in there.
    const found = db
      .prepare("SELECT id FROM users WHERE auth_provider = 'entra' AND (username = ? OR email = ? COLLATE NOCASE)")
      .all(address, address) as { id: number }[];
    if (found.length) return found.length === 1 ? { id: found[0]!.id } : null;
    // The first sign-in finds an account by its user name. So not when a local account has that name, or when people sign in
    // with something else than their address.
    const lost = db
      .prepare("SELECT 1 FROM users WHERE username = ? OR (external_id IS NOT NULL AND email <> username COLLATE NOCASE)")
      .get(address);
    return lost ? null : { id: null };
  }

  /** An account without a role for somebody who mails before the first sign-in. In the language that most people have. */
  addPerson(address: string, name: string | null): number {
    const person = this.whoHas(address);
    if (!person) throw new HttpError(400, "person_needed");
    if (person.id) return person.id; // somebody else made it meanwhile
    const login = address.toLowerCase();
    const r = this.ctx.db
      .prepare(
        `INSERT INTO users (username, password_hash, display_name, email, auth_provider, language)
         VALUES (?, '!', ?, ?, 'entra', (SELECT language FROM users GROUP BY language ORDER BY count(*) DESC, language LIMIT 1))`,
      )
      .run(login, oneLine(name ?? "").slice(0, 120) || null, login);
    const id = Number(r.lastInsertRowid);
    this.ctx.log.info({ user: id }, "created account from a mail");
    return id;
  }
}

interface FlowState {
  state: string;
  nonce: string;
  verifier: string;
  returnTo: string;
  redirectUri: string;
  exp: number;
}

/** Only a path on this site. No control characters: browsers drop tabs and line breaks, so "/<tab>/evil" would become "//evil". */
export const safeReturnTo = (v: unknown) => (typeof v === "string" && /^\/(?![/\\])[^\x00-\x20\\]*$/.test(v) ? v : "/");

export function registerSso(app: FastifyInstance, ctx: PlatformContext, sso: SsoService, startSession: (req: FastifyRequest, reply: FastifyReply, userId: number) => void) {
  /** What went into the cookie when somebody left for Microsoft. Null when it is gone, or was not made here. */
  const readFlow = (req: FastifyRequest) => {
    try {
      return JSON.parse(ctx.secrets.decrypt(req.cookies[cookieName(req, FLOW_COOKIE)] ?? "")) as FlowState;
    } catch {
      return null;
    }
  };
  /** With `__Host-` in the name (cookieName) a cookie has to have the path "/" and `secure`, also to take it away. */
  const forgetFlow = (reply: FastifyReply) => reply.clearCookie(cookieName(reply.request, FLOW_COOKIE), { path: "/", secure: reply.request.protocol === "https" });
  /** Back to the page somebody wanted, so it is still there for the next try. The sign-in page shows the reason. */
  const fail = (reply: FastifyReply, code: string, returnTo = "/") => {
    forgetFlow(reply);
    const page = returnTo.split("#")[0]!;
    return reply.redirect(`${page}${page.includes("?") ? "&" : "?"}sso_error=${encodeURIComponent(code)}`);
  };

  app.get("/api/auth/sso/login", async (req, reply) => {
    const returnTo = safeReturnTo((req.query as { returnTo?: string }).returnTo);
    if (!sso.isEnabled()) return fail(reply, "disabled", returnTo);
    const cfg = sso.getConfig();
    let config: oidc.Configuration;
    try {
      config = await sso.client(cfg);
    } catch (err) {
      ctx.log.error({ err }, "Microsoft sign-in: discovery failed");
      return fail(reply, "provider_unreachable", returnTo);
    }
    const flow: FlowState = {
      state: oidc.randomState(),
      nonce: oidc.randomNonce(),
      verifier: oidc.randomPKCECodeVerifier(),
      returnTo,
      redirectUri: sso.redirectUri(req, cfg),
      exp: Date.now() + FLOW_TTL_MS,
    };
    const url = oidc.buildAuthorizationUrl(config, {
      redirect_uri: flow.redirectUri,
      scope: "openid profile email",
      response_type: "code",
      state: flow.state,
      nonce: flow.nonce,
      code_challenge: await oidc.calculatePKCECodeChallenge(flow.verifier),
      code_challenge_method: "S256",
      prompt: "select_account",
    });
    // Lax so the browser sends it back on the top-level redirect from login.microsoftonline.com.
    reply.setCookie(cookieName(req, FLOW_COOKIE), ctx.secrets.encrypt(JSON.stringify(flow)), {
      path: "/",
      httpOnly: true,
      sameSite: "lax",
      secure: flow.redirectUri.startsWith("https:"),
      maxAge: FLOW_TTL_MS / 1000,
    });
    return reply.redirect(url.href);
  });

  app.get(SSO_CALLBACK_PATH, async (req, reply) => {
    const q = req.query as Record<string, string | undefined>;
    const flow = readFlow(req);
    if (q.error) {
      ctx.log.warn({ error: q.error, description: q.error_description }, "Microsoft sign-in returned an error");
      return fail(reply, q.error === "access_denied" ? "access_denied" : "provider_error", flow?.returnTo);
    }
    if (!flow || flow.exp < Date.now()) return fail(reply, "flow_expired", flow?.returnTo);
    const cfg = sso.getConfig();
    if (!sso.isEnabled()) return fail(reply, "disabled", flow.returnTo);
    let claims: SsoClaims;
    try {
      const config = await sso.client(cfg);
      const current = new URL(flow.redirectUri);
      current.search = new URLSearchParams(q as Record<string, string>).toString();
      const tokens = await oidc.authorizationCodeGrant(config, current, {
        pkceCodeVerifier: flow.verifier,
        expectedState: flow.state,
        expectedNonce: flow.nonce,
        idTokenExpected: true,
      });
      claims = tokens.claims() as unknown as SsoClaims;
    } catch (err) {
      ctx.log.warn({ err }, "Microsoft sign-in: token exchange or validation failed");
      // Then Microsoft refuses this app itself, such as with a client secret that has expired. Trying again does not help.
      const refused = ["invalid_client", "unauthorized_client"].includes((err as { error?: string }).error ?? "");
      return fail(reply, refused ? "provider_error" : "token_invalid", flow.returnTo);
    }
    const res = sso.resolveUser(claims, cfg, /^\s*nl\b/i.test(req.headers["accept-language"] ?? "") ? "nl" : "en");
    if (!res.ok) {
      ctx.log.warn({ username: claims.preferred_username, reason: res.error }, "Microsoft sign-in refused");
      return fail(reply, res.error, flow.returnTo);
    }
    forgetFlow(reply);
    startSession(req, reply, res.userId);
    return reply.redirect(flow.returnTo);
  });

  // Admin routes (/api/settings/* is admin-only).
  app.get("/api/settings/sso", async (req) => ({
    ...sso.getPublicConfig(),
    redirectUri: sso.redirectUri(req),
    callbackPath: SSO_CALLBACK_PATH,
  }));
  saveRoute(app, "/api/settings/sso", async (req) => {
    sso.saveConfig(req.body);
    sso.onSave?.();
    return { ...sso.getPublicConfig(), redirectUri: sso.redirectUri(req), callbackPath: SSO_CALLBACK_PATH };
  });
  app.post("/api/settings/sso/test", async (req) => {
    const { config } = (req.body ?? {}) as { config?: unknown };
    const cfg = config ? sso.merge(config) : sso.getConfig();
    try {
      return { ok: true, ...(await sso.test(cfg)) };
    } catch (err) {
      const e = err as { error?: string; error_description?: string; message?: string };
      return { ok: false, error: e.error_description?.split("\r\n")[0] ?? e.error ?? e.message ?? String(err) };
    }
  });
}

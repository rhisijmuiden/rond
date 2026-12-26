import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import * as z from "zod";
import type { PlatformContext } from "./context.js";
import { HttpError, cookieName, isUnder, requestPaths } from "./context.js";
import { NO_PASSWORD, hashPassword, verifyPassword } from "./crypto.js";
import { clearInitialPassword, initialPasswordInUse } from "./initial-password.js";
import { hasRole } from "./roles.js";
import { SESSION_MAX_MS, endSession, endSessionsOf, sessionUser, startSession, type SessionUser } from "./sessions.js";
import { SSO_PUBLIC_PATHS, SsoService, registerSso } from "./sso.js";
import { line } from "./text.js";

export const SESSION_COOKIE = "rond_session";
/** What this browser has to show for being signed in. */
export const sessionToken = (req: FastifyRequest) => req.cookies[cookieName(req, SESSION_COOKIE)];

declare module "fastify" {
  interface FastifyRequest {
    user?: SessionUser;
  }
}

const PUBLIC_API = new Set(["/api/auth/status", "/api/auth/login", "/api/system/health", ...SSO_PUBLIC_PATHS]);

/** Longer than any account has; without a limit the counters below would keep megabytes per attempt. A phone likes to put a space after a name. */
const loginSchema = z.object({ username: z.string().trim().max(128), password: z.string().max(256) });

/**
 * Failed password sign-ins are counted per address + user name (10 in 15 minutes), per user name from anywhere (50 in
 * 15 minutes, against guessing from many addresses) and per address (30 in 15 minutes, against one that keeps the server
 * busy with made-up names); above that the login answers 429 until the window passes.
 * An attempt counts as failed from the start, or many at the same time would all get through. A successful sign-in takes
 * it back and clears the address + user name counter.
 */
const LOGIN_WINDOW_MS = 15 * 60_000;
const LOGIN_LIMITS = { pair: 10, user: 50, address: 30 };
export class LoginThrottle {
  private fails = new Map<string, number[]>();
  constructor(private now: () => number = Date.now) {}
  private recent(key: string) {
    const t = this.now();
    const list = (this.fails.get(key) ?? []).filter((at) => t - at < LOGIN_WINDOW_MS);
    if (list.length) this.fails.set(key, list);
    else this.fails.delete(key);
    return list;
  }
  private keys(ip: string, username: string) {
    const u = username.trim().toLowerCase();
    // Of an IPv6 address only the first half counts: a connection at home has every address behind it. What "::" leaves out is zero.
    const network = (ip.split("::")[0] || ip).split(":").slice(0, 4).join(":");
    return { pair: `p:${ip}|${u}`, user: `u:${u}`, address: `a:${network}` };
  }
  blocked(ip: string, username: string) {
    const k = this.keys(ip, username);
    return this.recent(k.pair).length >= LOGIN_LIMITS.pair || this.recent(k.user).length >= LOGIN_LIMITS.user || this.recent(k.address).length >= LOGIN_LIMITS.address;
  }
  failed(ip: string, username: string) {
    const k = this.keys(ip, username);
    for (const key of Object.values(k)) this.fails.set(key, [...this.recent(key), this.now()]);
    // Keeps memory bounded when someone sprays many names.
    if (this.fails.size > 10_000) for (const key of [...this.fails.keys()].slice(0, 5_000)) this.fails.delete(key);
  }
  succeeded(ip: string, username: string) {
    const k = this.keys(ip, username);
    this.fails.delete(k.pair);
    for (const key of [k.user, k.address]) this.fails.set(key, this.recent(key).slice(0, -1));
  }
}

export function registerAuth(app: FastifyInstance, ctx: PlatformContext, sso = new SsoService(ctx), throttle = new LoginThrottle()) {
  const signIn = (req: FastifyRequest, reply: FastifyReply, userId: number) =>
    reply.setCookie(cookieName(req, SESSION_COOKIE), startSession(ctx.db, userId), {
      path: "/", // __Host- needs this one, and no domain
      httpOnly: true,
      sameSite: "strict",
      secure: req.protocol === "https",
      // The server decides when a session ends (sessions.ts); the cookie only has to live long enough.
      maxAge: SESSION_MAX_MS / 1000,
    });

  /** Call before checking a password, and `throttle.succeeded` when it was right. */
  const countAttempt = (req: FastifyRequest, username: string) => {
    if (throttle.blocked(req.ip, username)) {
      ctx.log.warn({ username, ip: req.ip }, "password held back after too many failed attempts");
      throw new HttpError(429, "too_many_attempts");
    }
    throttle.failed(req.ip, username);
  };

  registerSso(app, ctx, sso, signIn);

  /** Who is asking, as it is now. Without a session only the public routes answer. */
  const checkSession = (req: FastifyRequest) => {
    const token = sessionToken(req);
    req.user = token ? sessionUser(ctx.db, token) : undefined;
    const { route, decoded } = requestPaths(req);
    const isPublic = route ? PUBLIC_API.has(route) && PUBLIC_API.has(decoded) : PUBLIC_API.has(decoded);
    if (isPublic) return;
    if (!req.user) throw new HttpError(401, "unauthorized");
    // A page that was left open can still show whoever was in before. What is on it must not go in the name of this one.
    const shown = req.headers["x-rond-user"];
    if (shown !== undefined && shown !== String(req.user.id)) throw new HttpError(401, "other_person");
  };

  /**
   * Whether a page of ours sent this. SameSite cookies keep other sites out, but not the other names under our own domain,
   * like www.example.com. Browsers tell in Sec-Fetch-Site; Safari only since 16.4, and none of them without https. Then
   * Origin has to do, by name only: a proxy can leave out the port, or pass on a name of its own instead of the public one.
   */
  const isFromUs = (req: FastifyRequest) => {
    const { origin, "sec-fetch-site": site } = req.headers;
    if (site) return site === "same-origin" || site === "none";
    if (!origin) return true; // no browser, or a very old one
    const name = URL.parse(origin)?.hostname;
    return !!name && (name === req.hostname || name === URL.parse(sso.getConfig().publicUrl)?.hostname);
  };

  app.addHook("onRequest", async (req) => {
    // Checked on the routed path: "/%61pi/users" reaches the same handler as "/api/users".
    if (!isUnder(req, "/api/")) return;
    checkSession(req);
    if (req.method !== "GET" && req.method !== "HEAD" && !isFromUs(req)) throw new HttpError(403, "forbidden");
  });
  // Again when all of the request is in. That can take minutes, and meanwhile somebody can have lost a role.
  app.addHook("preHandler", async (req) => {
    if (isUnder(req, "/api/")) checkSession(req);
  });

  app.get("/api/auth/status", async (req) => ({
    // Always false: the first administrator is created on first start. Kept because the contract has it.
    setupRequired: false,
    user: req.user ?? null,
    sso: sso.isEnabled() ? { provider: "entra", label: sso.getConfig().buttonLabel || null } : null,
    // Only administrators can do something about it, so only they get the warning.
    ...(hasRole(req.user, "admin") ? { initialPasswordInUse: initialPasswordInUse(ctx) } : {}),
  }));

  app.post("/api/auth/login", { bodyLimit: 16 * 1024 }, async (req, reply) => {
    const body = loginSchema.parse(req.body);
    countAttempt(req, body.username);
    // Microsoft accounts have no password; they only sign in through SSO.
    const row = ctx.db.prepare("SELECT id, password_hash FROM users WHERE username = ? AND auth_provider = 'local'").get(body.username) as
      | { id: number; password_hash: string }
      | undefined;
    // Always run a hash comparison to keep timing similar for unknown users.
    const ok = await verifyPassword(body.password, row?.password_hash ?? NO_PASSWORD);
    if (!row || !ok) throw new HttpError(401, "invalid_credentials");
    throttle.succeeded(req.ip, body.username);
    signIn(req, reply, row.id);
    return { ok: true };
  });

  // The cookie stays, and is worth nothing any more. This answer can come so late that the browser has the cookie of the next person by then.
  app.post("/api/auth/logout", async (req) => {
    const token = sessionToken(req);
    if (token) endSession(ctx.db, token);
    return { ok: true };
  });

  app.put("/api/auth/profile", async (req) => {
    const body = z
      .object({ displayName: line(0, 120).nullable().optional(), email: z.email().nullable().optional(), language: z.enum(["en", "nl"]).optional() })
      .parse(req.body);
    const u = req.user!;
    // Microsoft says who somebody is. Otherwise anyone could take the name of a colleague, or of all fixers together.
    if (u.authProvider !== "local" && (body.displayName !== undefined || body.email !== undefined)) throw new HttpError(400, "sso_account");
    ctx.db
      .prepare("UPDATE users SET display_name = ?, email = ?, language = ? WHERE id = ?")
      // null clears a field, a missing field stays as it is.
      .run(body.displayName === undefined ? u.displayName : body.displayName || null, body.email === undefined ? u.email : body.email, body.language ?? u.language, u.id);
    return { ok: true };
  });

  app.put("/api/auth/password", async (req) => {
    const body = z.object({ current: z.string().max(256), next: z.string().min(10).max(256) }).parse(req.body);
    if (req.user!.authProvider !== "local") throw new HttpError(400, "sso_account");
    const row = ctx.db.prepare("SELECT password_hash FROM users WHERE id = ?").get(req.user!.id) as { password_hash: string };
    countAttempt(req, req.user!.username);
    if (!(await verifyPassword(body.current, row.password_hash))) throw new HttpError(400, "invalid_current_password");
    throttle.succeeded(req.ip, req.user!.username);
    ctx.db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(await hashPassword(body.next), req.user!.id);
    clearInitialPassword(ctx, req.user!.id);
    endSessionsOf(ctx.db, req.user!.id, sessionToken(req));
    return { ok: true };
  });
}

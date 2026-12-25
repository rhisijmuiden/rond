import type { FastifyInstance } from "fastify";
import * as z from "zod";
import { SESSION_COOKIE } from "./auth.js";
import type { PlatformContext } from "./context.js";
import { HttpError, requestPaths } from "./context.js";
import { hashPassword } from "./crypto.js";
import { clearInitialPassword } from "./initial-password.js";
import { ROLES, parseRoles, requireRole, serializeRoles } from "./roles.js";
import { endSessionsOf } from "./sessions.js";
import type { SsoService } from "./sso.js";
import { line } from "./text.js";

/** Platform routes that only administrators may use, reading included. */
const ADMIN_ONLY = [/^\/api\/settings(\/|$)/, /^\/api\/backup(\/|$)/, /^\/api\/users(\/|$)/, /^\/api\/system\/update(\/|$)/];

type Row = Record<string, unknown>;

/** `changed` is called when someone gets other roles, or is about to be deleted; then the roles are already gone. */
export function registerUsers(app: FastifyInstance, ctx: PlatformContext, sso: SsoService, changed: () => void = () => undefined) {
  app.addHook("preHandler", async (req) => {
    // Both the route pattern and the decoded path: "/api/%75sers" is the /api/users route.
    const { route, decoded } = requestPaths(req);
    if (ADMIN_ONLY.some((r) => r.test(decoded) || (route !== null && r.test(route)))) requireRole(req, "admin");
  });

  const pub = (r: Row) => ({
    id: Number(r.id),
    username: String(r.username),
    displayName: (r.display_name as string) ?? null,
    email: (r.email as string) ?? null,
    roles: parseRoles(r.roles),
    language: String(r.language),
    authProvider: String(r.auth_provider),
    linked: !!r.external_id,
    createdAt: String(r.created_at),
    lastSeenAt: (r.last_seen_at as string) ?? null,
  });
  const byId = (id: number) => ctx.db.prepare("SELECT * FROM users WHERE id = ?").get(id) as Row | undefined;
  /**
   * Refuses a change that leaves nobody who can manage the system. Pre-added Microsoft accounts that never signed in do
   * not count: a typing error in that address would lock everyone out.
   */
  const keepAnAdmin = (id: number) => {
    const others = ctx.db.prepare("SELECT roles FROM users WHERE id != ? AND (auth_provider = 'local' OR external_id IS NOT NULL)").all(id) as Row[];
    if (!others.some((r) => parseRoles(r.roles).includes("admin"))) throw new HttpError(400, "last_admin");
  };

  app.get("/api/users", async () => ({ users: (ctx.db.prepare("SELECT * FROM users ORDER BY username COLLATE NOCASE").all() as Row[]).map(pub) }));

  const base = z.object({
    displayName: line(0, 120).nullable().optional(),
    email: z.email().nullable().optional().or(z.literal("").transform(() => null)),
    roles: z.array(z.enum(ROLES)),
    language: z.enum(["en", "nl"]).optional(),
  });

  app.post("/api/users", async (req) => {
    const b = base
      .extend({
        username: z.string().trim().min(3).max(128),
        // "entra": a Microsoft account (username = the Microsoft sign-in name, e.g. jan@example.com); no password.
        authProvider: z.enum(["local", "entra"]).default("local"),
        password: z.string().max(256).optional(),
      })
      .refine((v) => v.authProvider === "entra" || /^[\w.@-]+$/.test(v.username), { path: ["username"], message: "username_invalid" })
      .parse(req.body);
    const entra = b.authProvider === "entra";
    if (entra && !sso.domainAllowed(b.username)) throw new HttpError(400, "domain_not_allowed");
    if (!entra && (!b.password || b.password.length < 10)) throw new HttpError(400, "password_too_short");
    const username = entra ? b.username.toLowerCase() : b.username;
    const hash = entra ? "!" : await hashPassword(b.password!);
    if (ctx.db.prepare("SELECT 1 FROM users WHERE username = ?").get(username)) throw new HttpError(409, "username_taken");
    const r = ctx.db
      .prepare("INSERT INTO users (username, password_hash, display_name, email, roles, language, auth_provider) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(username, hash, b.displayName || null, b.email ?? null, serializeRoles(b.roles), b.language ?? "en", b.authProvider);
    return pub(byId(Number(r.lastInsertRowid))!);
  });

  app.put("/api/users/:id", async (req) => {
    const id = Number((req.params as { id: string }).id);
    const b = base.extend({ password: z.string().max(256).optional() }).parse(req.body);
    if (b.password && b.password.length < 10) throw new HttpError(400, "password_too_short");
    const hash = b.password ? await hashPassword(b.password) : null;
    // No await from here on, so the last-admin check and the update cannot be interleaved with another request.
    const cur = byId(id);
    if (!cur) throw new HttpError(404, "not_found");
    if (hash && cur.auth_provider !== "local") throw new HttpError(400, "sso_account");
    const roles = serializeRoles(b.roles);
    const rolesChanged = roles !== serializeRoles(parseRoles(cur.roles));
    if (parseRoles(cur.roles).includes("admin") && !b.roles.includes("admin")) keepAnAdmin(id);
    ctx.db.transaction(() => {
      ctx.db
        .prepare("UPDATE users SET display_name = ?, email = ?, roles = ?, language = ?, password_hash = ? WHERE id = ?")
        .run(
          b.displayName === undefined ? (cur.display_name as string | null) : b.displayName || null,
          b.email === undefined ? (cur.email as string | null) : b.email,
          roles,
          b.language ?? String(cur.language),
          hash ?? String(cur.password_hash),
          id,
        );
      if (hash || rolesChanged) endSessionsOf(ctx.db, id, id === req.user!.id ? req.cookies[SESSION_COOKIE] : undefined);
      if (rolesChanged) changed();
    });
    if (hash) clearInitialPassword(ctx, id);
    return pub(byId(id)!);
  });

  app.delete("/api/users/:id", async (req) => {
    const id = Number((req.params as { id: string }).id);
    if (id === req.user!.id) throw new HttpError(400, "cannot_delete_self");
    const cur = byId(id);
    if (!cur) throw new HttpError(404, "not_found");
    if (parseRoles(cur.roles).includes("admin")) keepAnAdmin(id);
    ctx.db.transaction(() => {
      // First somebody without roles, so the app lets go of their work in the same way as when an admin takes the roles away.
      ctx.db.prepare("UPDATE users SET roles = '[]' WHERE id = ?").run(id);
      changed();
      ctx.db.prepare("DELETE FROM users WHERE id = ?").run(id);
    });
    clearInitialPassword(ctx, id);
    return { ok: true };
  });
}

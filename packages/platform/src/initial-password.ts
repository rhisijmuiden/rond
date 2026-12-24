import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { PlatformContext } from "./context.js";
import { hashPassword, verifyPassword } from "./crypto.js";
import { serializeRoles } from "./roles.js";

/** File in the conf dir with the random password of the first administrator. Never part of a backup. */
export const INITIAL_PASSWORD_FILE = "initial-password";
/** User name of the first administrator, the way in when Microsoft sign-in does not work. */
export const FIRST_ADMIN = "admin";
/** Setting: id of the account that still has its initial password, or null. */
const USER_KEY = "auth.initialPasswordUser";

/** What these functions need; the command line has no server or log. */
export type AccountContext = Pick<PlatformContext, "config" | "db" | "settings">;

export const randomPassword = () => randomBytes(18).toString("base64url");

const passwordFile = (ctx: AccountContext) => join(ctx.config.confDir, INITIAL_PASSWORD_FILE);
const initialUserId = (ctx: AccountContext) => ctx.settings.get<number | null>(USER_KEY, null);

export const initialPasswordInUse = (ctx: PlatformContext) => initialUserId(ctx) !== null;

/** Call after the password of `userId` changed or the account was deleted. */
export function clearInitialPassword(ctx: AccountContext, userId: number) {
  if (initialUserId(ctx) !== userId) return;
  rmSync(passwordFile(ctx), { force: true });
  ctx.settings.set(USER_KEY, null);
}

/** "user:password" from ROND_DEFAULT_ADMIN, for development and tests only. */
function developmentAdmin(ctx: PlatformContext) {
  const spec = process.env.ROND_DEFAULT_ADMIN;
  if (!spec) return null;
  if (ctx.config.packaged) {
    ctx.log.warn("ROND_DEFAULT_ADMIN is ignored in the installed package");
    return null;
  }
  const i = spec.indexOf(":");
  if (i < 1 || i === spec.length - 1) throw new Error("ROND_DEFAULT_ADMIN must be user:password");
  return { username: spec.slice(0, i), password: spec.slice(i + 1) };
}

/**
 * First start (no accounts yet): creates the local administrator. Its random password goes to a file only root and
 * the service can read; the log shows the path, never the password.
 */
export async function ensureFirstAdmin(ctx: PlatformContext) {
  const file = passwordFile(ctx);
  const accounts = (ctx.db.prepare("SELECT COUNT(*) AS n FROM users").get() as { n: number }).n;
  if (accounts > 0) return dropStalePassword(ctx, file);

  const insert = ctx.db.prepare("INSERT INTO users (username, password_hash, roles) VALUES (?, ?, ?)");
  const dev = developmentAdmin(ctx);
  if (dev) {
    insert.run(dev.username, await hashPassword(dev.password), serializeRoles(["admin"]));
    ctx.log.warn({ username: dev.username }, "created administrator from ROND_DEFAULT_ADMIN (development only)");
    return;
  }
  const password = randomPassword();
  // File first: an account whose password nobody can read would lock everyone out. Remove an old file so the mode applies.
  rmSync(file, { force: true });
  writeFileSync(file, `${password}\n`, { mode: 0o600, flag: "wx" });
  const res = insert.run(FIRST_ADMIN, await hashPassword(password), serializeRoles(["admin"]));
  ctx.settings.set(USER_KEY, Number(res.lastInsertRowid));
  ctx.log.warn({ username: FIRST_ADMIN, file }, "created the first administrator; its password is in this file until it is changed");
}

/** After a restore (or a manual change) the file can belong to an account that no longer has that password. */
async function dropStalePassword(ctx: PlatformContext, file: string) {
  if (!existsSync(file)) return;
  const id = initialUserId(ctx);
  const row = id === null ? undefined : (ctx.db.prepare("SELECT password_hash FROM users WHERE id = ?").get(id) as { password_hash: string } | undefined);
  if (row && (await verifyPassword(readFileSync(file, "utf8").trim(), row.password_hash))) return;
  rmSync(file, { force: true });
  if (id !== null) ctx.settings.set(USER_KEY, null);
}

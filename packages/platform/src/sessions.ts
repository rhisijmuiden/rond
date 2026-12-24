import { hash } from "node:crypto";
import { randomToken } from "./crypto.js";
import type { Db } from "./db.js";
import { hasRole, parseRoles, type Role } from "./roles.js";

/**
 * Sign-in sessions. The browser holds a random token, the database only its SHA-256: someone who reads the database or a
 * backup cannot sign in with it. (The token is random, so it needs no slow password hash.)
 */

/** Not used for this long: signed out. */
export const SESSION_IDLE_MS = 12 * 60 * 60_000;
/** Signed out this long after signing in, however busy. An account that was closed at Microsoft works no longer than this. */
export const SESSION_MAX_MS = 7 * 24 * 60 * 60_000;
export const ADMIN_SESSION_MAX_MS = 24 * 60 * 60_000;
/** Use of a session is written down at most this often, so most requests only read. */
const TOUCH_MS = 60_000;

export interface SessionUser {
  id: number;
  username: string;
  displayName: string | null;
  email: string | null;
  /** Empty = customer. */
  roles: Role[];
  language: "en" | "nl";
  /** "local" (password) or "entra" (Microsoft sign-in). */
  authProvider: "local" | "entra";
}

const hashOf = (token: string) => hash("sha256", token);
const seen = (db: Db, userId: number, now: number) => db.prepare("UPDATE users SET last_seen_at = ? WHERE id = ?").run(new Date(now).toISOString(), userId);

/** Returns the token for the cookie. */
export function startSession(db: Db, userId: number, now = Date.now()): string {
  const token = randomToken();
  db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(now);
  db.prepare("INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)").run(hashOf(token), userId, now, now + SESSION_IDLE_MS);
  seen(db, userId, now);
  return token;
}

/** The user of a valid session. Using it moves the end forward, up to the maximum after signing in. */
export function sessionUser(db: Db, token: string, now = Date.now()): SessionUser | undefined {
  const tokenHash = hashOf(token);
  const row = db
    .prepare(
      `SELECT u.id, u.username, u.display_name, u.email, u.roles, u.language, u.auth_provider, u.last_seen_at, s.created_at, s.expires_at
         FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`,
    )
    .get(tokenHash) as Record<string, unknown> | undefined;
  if (!row) return undefined;
  const roles = parseRoles(row.roles);
  const lastMoment = Number(row.created_at) + (hasRole({ roles }, "admin") ? ADMIN_SESSION_MAX_MS : SESSION_MAX_MS);
  if (Math.min(Number(row.expires_at), lastMoment) <= now) return undefined;

  const id = Number(row.id);
  const expiresAt = Math.min(now + SESSION_IDLE_MS, lastMoment);
  if (expiresAt - Number(row.expires_at) >= TOUCH_MS) db.prepare("UPDATE sessions SET expires_at = ? WHERE token_hash = ?").run(expiresAt, tokenHash);
  if (!row.last_seen_at || now - Date.parse(String(row.last_seen_at)) >= TOUCH_MS) seen(db, id, now);

  return {
    id,
    username: String(row.username),
    displayName: (row.display_name as string) ?? null,
    email: (row.email as string) ?? null,
    roles,
    language: row.language === "nl" ? "nl" : "en",
    authProvider: row.auth_provider === "entra" ? "entra" : "local",
  };
}

export function endSession(db: Db, token: string) {
  db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(hashOf(token));
}

/** Signs a user out everywhere, except in the session of `keepToken`. */
export function endSessionsOf(db: Db, userId: number, keepToken = "") {
  db.prepare("DELETE FROM sessions WHERE user_id = ? AND token_hash != ?").run(userId, hashOf(keepToken));
}

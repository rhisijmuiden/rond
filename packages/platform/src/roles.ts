import type { FastifyRequest } from "fastify";
import { HttpError } from "./context.js";
import type { Db } from "./db.js";

/**
 * Roles are a set, not a rank (see docs/api-contract.md). No role = customer.
 * - fixer: works on tickets
 * - lead:  sets priorities, assigns work
 * - admin: everything, including the system pages
 */
export const ROLES = ["fixer", "lead", "admin"] as const;
export type Role = (typeof ROLES)[number];

/** Reads `users.roles`. Unknown values are dropped, so a stray value never grants anything. */
export function parseRoles(json: unknown): Role[] {
  try {
    const list: unknown = JSON.parse(String(json));
    return Array.isArray(list) ? ROLES.filter((r) => list.includes(r)) : [];
  } catch {
    return [];
  }
}

/** The value for `users.roles`: no duplicates, fixed order. */
export const serializeRoles = (roles: readonly Role[]) => JSON.stringify(ROLES.filter((r) => roles.includes(r)));

/** `admin` passes every check; `lead` and `fixer` do not imply each other. */
export const hasRole = (user: { roles: readonly Role[] } | null | undefined, role: Role) => !!user && (user.roles.includes("admin") || user.roles.includes(role));

/** Everyone with at least one role. */
export const isStaff = (user: { roles: readonly Role[] } | null | undefined) => !!user && user.roles.length > 0;

/**
 * Refuses a change that leaves nobody who can manage the system. Microsoft accounts only count while people can sign in
 * with them, and not before the first time: a typing error in that address would lock everyone out.
 */
export function keepAnAdmin(db: Db, microsoftIsOn: boolean, without = 0) {
  const left = db.prepare("SELECT roles FROM users WHERE id != ? AND (auth_provider = 'local' OR (? AND external_id IS NOT NULL))").all(without, Number(microsoftIsOn)) as { roles: string }[];
  if (!left.some((u) => parseRoles(u.roles).includes("admin"))) throw new HttpError(400, "last_admin");
}

/** Throws 403 unless the signed-in user has `role`. */
export function requireRole(req: FastifyRequest, role: Role) {
  if (!hasRole(req.user, role)) throw new HttpError(403, "forbidden");
}

/** Throws 403 for customers. */
export function requireStaff(req: FastifyRequest) {
  if (!isStaff(req.user)) throw new HttpError(403, "forbidden");
}

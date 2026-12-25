/** Roles a person can have. No roles means customer: everyone who signs in. See docs/api-contract.md. */
export const ROLES = ["fixer", "lead", "admin"] as const;
export type Role = (typeof ROLES)[number];
/** What a page or menu item can ask for: a role, or "staff" for everyone with at least one role. */
export type Access = Role | "staff";

/** `admin` passes every check; `lead` and `fixer` do not imply each other. The server checks again. */
export function hasRole(user: { roles: readonly Role[] } | null | undefined, access?: Access): boolean {
  if (!access) return true;
  if (!user) return false;
  return access === "staff" ? user.roles.length > 0 : user.roles.includes("admin") || user.roles.includes(access);
}

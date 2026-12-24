/** Roles a person can have. No roles means customer: everyone who signs in. See docs/api-contract.md. */
export const ROLES = ["fixer", "lead", "admin"] as const;
export type Role = (typeof ROLES)[number];

/** `admin` passes every check; `lead` and `fixer` do not imply each other. The server checks again. */
export function hasRole(user: { roles: readonly Role[] } | null | undefined, role?: Role): boolean {
  if (!role) return true;
  return !!user && (user.roles.includes("admin") || user.roles.includes(role));
}

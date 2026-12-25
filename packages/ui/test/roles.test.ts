import assert from "node:assert/strict";
import { test } from "node:test";
import { hasRole, type Role } from "../src/roles.ts";

const user = (...roles: Role[]) => ({ roles });

test("staff is everyone with a role, and only them", () => {
  for (const role of ["fixer", "lead", "admin"] as const) assert.ok(hasRole(user(role), "staff"));
  assert.ok(!hasRole(user(), "staff"));
  assert.ok(!hasRole(null, "staff"));
});

test("an admin may do everything, the other roles only their own part", () => {
  assert.ok(hasRole(user("admin"), "lead"));
  assert.ok(!hasRole(user("lead"), "fixer"));
  assert.ok(hasRole(user()), "without a role asked for, everyone may");
});

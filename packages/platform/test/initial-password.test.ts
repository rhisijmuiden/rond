/** First start: one administrator with a random password in a file, and that file goes when it is no longer needed. */
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { browser, signedIn, startTestPlatform } from "./helpers.ts";

const fresh = () => startTestPlatform({ env: { ROND_DEFAULT_ADMIN: undefined } });
const fileOf = (root: string) => join(root, "conf", "initial-password");

test("created on first start, removed when the administrator changes the password", async () => {
  const t = await fresh();
  try {
    const file = fileOf(t.root);
    assert.equal(statSync(file).mode & 0o777, 0o600);
    const password = readFileSync(file, "utf8").trim();
    assert.ok(password.length >= 20);
    assert.equal((await browser(t.p)("GET", "/api/auth/status")).body.setupRequired, false);
    assert.equal((await browser(t.p)("POST", "/api/auth/login", { username: "admin", password: "admin" })).status, 401);

    const admin = await signedIn(t.p, { username: "admin", password });
    const status = (await admin("GET", "/api/auth/status")).body;
    assert.deepEqual(status.user.roles, ["admin"]);
    assert.equal(status.initialPasswordInUse, true);
    assert.equal((await admin("PUT", "/api/auth/password", { current: "wrong", next: "a much better password" })).status, 400);
    assert.ok(existsSync(file), "a failed change leaves the file");
    assert.equal((await admin("PUT", "/api/auth/password", { current: password, next: "a much better password" })).status, 200);
    assert.equal(existsSync(file), false);
    assert.equal((await admin("GET", "/api/auth/status")).body.initialPasswordInUse, false);
  } finally {
    await t.stop();
  }
});

for (const how of ["reset", "delete"] as const) {
  test(`removed when another administrator does a ${how}`, async () => {
    const t = await fresh();
    try {
      const file = fileOf(t.root);
      const first = await signedIn(t.p, { username: "admin", password: readFileSync(file, "utf8").trim() });
      const firstId = (await first("GET", "/api/auth/status")).body.user.id;
      const made = await first("POST", "/api/users", { username: "boss", password: "0123456789ab", roles: ["admin"] });
      const boss = await signedIn(t.p, { username: "boss", password: "0123456789ab" });
      // Changes to someone else, or to something else than the password, do not touch the file.
      await first("PUT", `/api/users/${made.body.id}`, { roles: ["admin"], password: "boss gets another" });
      await first("PUT", `/api/users/${firstId}`, { roles: ["admin"], displayName: "Beheer" });
      assert.ok(existsSync(file));
      const again = await signedIn(t.p, { username: "boss", password: "boss gets another" });
      assert.equal((await boss("GET", "/api/users")).status, 401);
      const res = how === "reset" ? await again("PUT", `/api/users/${firstId}`, { roles: ["admin"], password: "a brand new password" }) : await again("DELETE", `/api/users/${firstId}`);
      assert.equal(res.status, 200);
      assert.equal(existsSync(file), false);
      assert.equal((await again("GET", "/api/auth/status")).body.initialPasswordInUse, false);
    } finally {
      await t.stop();
    }
  });
}

test("a restart keeps the password, and a file that no longer fits is removed", async () => {
  const t = await fresh();
  const file = fileOf(t.root);
  const password = readFileSync(file, "utf8");
  await t.p.server.close();
  const second = await startTestPlatform({ root: t.root, env: { ROND_DEFAULT_ADMIN: undefined } });
  assert.equal(readFileSync(file, "utf8"), password);
  await second.p.server.close();
  // For example after restoring a backup of another installation.
  writeFileSync(file, "not-the-password\n");
  const third = await startTestPlatform({ root: t.root, env: { ROND_DEFAULT_ADMIN: undefined } });
  assert.equal(existsSync(file), false);
  await third.stop();
});

test("ROND_DEFAULT_ADMIN does nothing in the installed package", async () => {
  const t = await startTestPlatform({ env: { ROND_PACKAGED: "1", ROND_DEFAULT_ADMIN: "admin:admin" } });
  try {
    assert.ok(existsSync(fileOf(t.root)));
    assert.equal((await browser(t.p)("POST", "/api/auth/login", { username: "admin", password: "admin" })).status, 401);
  } finally {
    await t.stop();
  }
});

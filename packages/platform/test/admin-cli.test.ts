/** `rond-admin reset-password`, used next to a running service. */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { resetPassword, runAdminCommand } from "../src/index.ts";
import { browser, signedIn, startTestPlatform, type TestPlatform } from "./helpers.ts";

const APP = { id: "testapp", name: "Test App", defaultPort: 0 };
let t: TestPlatform;
test.before(async () => {
  t = await startTestPlatform({ env: { ROND_DEFAULT_ADMIN: undefined } });
});
test.after(() => t.stop());

async function run(...args: string[]) {
  const saved = { data: process.env.ROND_DATA_DIR, conf: process.env.ROND_CONF_DIR };
  process.env.ROND_DATA_DIR = join(t.root, "data");
  process.env.ROND_CONF_DIR = join(t.root, "conf");
  const lines: string[] = [];
  try {
    const code = await runAdminCommand(APP, args, (text) => lines.push(text));
    const out = lines.join("\n");
    return { code, out, password: /^ {2}(\S{20,})$/m.exec(out)?.[1] ?? "" };
  } finally {
    for (const [k, v] of [["ROND_DATA_DIR", saved.data], ["ROND_CONF_DIR", saved.conf]] as const) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
}
const login = async (username: string, password: string) => (await browser(t.p)("POST", "/api/auth/login", { username, password })).status;

test("a lost first password: a new one is shown and the file goes", async () => {
  const file = join(t.root, "conf", "initial-password");
  assert.ok(existsSync(file));
  const r = await run("reset-password");
  assert.equal(r.code, 0);
  assert.match(r.out, /New password for admin/);
  assert.equal(await login("admin", r.password), 200);
  assert.equal(existsSync(file), false);
  const admin = await signedIn(t.p, { username: "admin", password: r.password });
  assert.equal((await admin("GET", "/api/auth/status")).body.initialPasswordInUse, false);

  const again = await run("reset-password", "ADMIN");
  assert.notEqual(again.password, r.password);
  assert.equal((await admin("GET", "/api/users")).status, 401, "signed out everywhere");
  assert.equal(await login("admin", r.password), 401);
  assert.equal(await login("admin", again.password), 200);
});

test("another local account keeps its roles, and its own sessions end only", async () => {
  const { password } = await run("reset-password");
  const admin = await signedIn(t.p, { username: "admin", password });
  await admin("POST", "/api/users", { username: "jan", password: "0123456789ab", roles: ["fixer"] });
  const jan = await signedIn(t.p, { username: "jan", password: "0123456789ab" });
  const r = await run("reset-password", "jan");
  assert.equal(r.code, 0);
  assert.match(r.out, /not an administrator/);
  assert.equal((await jan("GET", "/api/system/info")).status, 401);
  assert.equal((await admin("GET", "/api/system/info")).status, 200);
  const back = await signedIn(t.p, { username: "jan", password: r.password });
  assert.deepEqual((await back("GET", "/api/auth/status")).body.user.roles, ["fixer"]);
});

test("the first administrator comes back when it is gone or no longer an administrator", async () => {
  const { db } = t.p.ctx;
  db.prepare("UPDATE users SET roles = '[\"lead\"]' WHERE username = 'admin'").run();
  let r = await run("reset-password");
  assert.doesNotMatch(r.out, /not an administrator/);
  let admin = await signedIn(t.p, { username: "admin", password: r.password });
  assert.deepEqual((await admin("GET", "/api/auth/status")).body.user.roles, ["lead", "admin"]);

  db.prepare("DELETE FROM users WHERE username = 'admin'").run();
  r = await run("reset-password");
  assert.match(r.out, /Created administrator admin/);
  admin = await signedIn(t.p, { username: "admin", password: r.password });
  assert.equal((await admin("GET", "/api/users")).status, 200);
});

test("what it refuses, without a stack trace", async () => {
  t.p.ctx.db.prepare("INSERT INTO users (username, password_hash, auth_provider) VALUES ('piet@example.com', '!', 'entra')").run();
  for (const [args, text] of [
    [["reset-password", "nobody"], /no account "nobody"/],
    [["reset-password", "piet@example.com"], /signs in with Microsoft/],
    [["reset-password", "--force"], /Usage/],
    [["reset-password", "jan", "extra"], /Usage/],
    [["drop-everything"], /Usage/],
    [[], /Usage/],
  ] as const) {
    const r = await run(...args);
    assert.deepEqual([r.code, r.password], [1, ""], args.join(" "));
    assert.match(r.out, text);
  }
  assert.equal((await run("help")).code, 0);
  assert.equal((t.p.ctx.db.prepare("SELECT password_hash AS h FROM users WHERE username = 'piet@example.com'").get() as { h: string }).h, "!");
  await assert.rejects(resetPassword(t.p.ctx, "nobody"));
});

test("without a database it says so and makes none", async () => {
  const saved = t.root;
  const empty = join(saved, "empty");
  t.root = empty;
  try {
    const r = await run("reset-password");
    assert.equal(r.code, 1);
    assert.match(r.out, /has no database/);
    assert.equal(existsSync(join(empty, "data", "app.db")), false);
  } finally {
    t.root = saved;
  }
});

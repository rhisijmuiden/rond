import assert from "node:assert/strict";
import { test } from "node:test";
import { NO_PASSWORD, hashPassword, verifyPassword } from "../src/index.ts";
import { ADMIN, browser, signedIn, startTestPlatform, type TestPlatform } from "./helpers.ts";

let t: TestPlatform;
let admin: ReturnType<typeof browser>;
test.before(async () => {
  t = await startTestPlatform();
  admin = await signedIn(t.p);
});
test.after(() => t.stop());

const list = async () => (await admin("GET", "/api/users")).body.users as { id: number; username: string; roles: string[]; lastSeenAt: string | null }[];
const idOf = async (name: string) => (await list()).find((u) => u.username === name)!.id;

test("people: create, change, delete", async () => {
  const made = await admin("POST", "/api/users", { username: "jan", authProvider: "local", password: "0123456789ab", roles: ["lead", "fixer"], displayName: "Jan Jansen", language: "nl" });
  assert.equal(made.status, 200);
  assert.deepEqual({ ...made.body, id: 0, createdAt: "" }, {
    id: 0, username: "jan", displayName: "Jan Jansen", email: null, roles: ["fixer", "lead"], language: "nl", authProvider: "local", linked: false, createdAt: "", lastSeenAt: null, mailRefused: false,
  });
  assert.match(made.body.createdAt, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
  assert.equal((await admin("POST", "/api/users", { username: "JAN", password: "0123456789ab", roles: [] })).body.error, "username_taken");
  assert.equal((await admin("POST", "/api/users", { username: "piet", password: "short", roles: [] })).body.error, "password_too_short");
  assert.equal((await admin("POST", "/api/users", { username: "piet", password: "0123456789ab", roles: ["boss"] })).status, 400);

  const jan = await signedIn(t.p, { username: "jan ", password: "0123456789ab" }); // phones put a space after a word
  await jan("GET", "/api/auth/status");
  assert.ok((await list()).find((u) => u.username === "jan")!.lastSeenAt);
  // Fields that are not sent stay as they are: another admin can have changed them since.
  const renamed = await admin("PUT", `/api/users/${made.body.id}`, { displayName: "Jan" });
  assert.deepEqual([renamed.body.displayName, renamed.body.language, renamed.body.roles], ["Jan", "nl", ["fixer", "lead"]]);
  assert.equal((await jan("GET", "/api/system/info")).status, 200, "with the same roles somebody stays signed in");
  const changed = await admin("PUT", `/api/users/${made.body.id}`, { roles: ["fixer"], password: "another password" });
  assert.deepEqual([changed.body.displayName, changed.body.language, changed.body.roles], ["Jan", "nl", ["fixer"]]);
  assert.equal((await jan("GET", "/api/system/info")).status, 401, "a new password ends the sessions");

  assert.equal((await admin("DELETE", `/api/users/${made.body.id}`)).status, 200);
  assert.equal((await admin("DELETE", `/api/users/${made.body.id}`)).status, 404);
});

test("people: whose address does not work, until there is another one or an administrator says so", async () => {
  const { id } = (await admin("POST", "/api/users", { username: "eva@example.com", authProvider: "local", password: "0123456789ab", roles: [], email: "vea@example.com" })).body;
  const save = async (changes: object) => (await admin("PUT", `/api/users/${id}`, changes)).body.mailRefused;
  for (const column of ["mail_refused", "mail_bounced"]) {
    const mark = (address: string) => t.p.ctx.db.prepare(`UPDATE users SET ${column} = ? WHERE id = ?`).run(address, id);
    mark("vea@example.com");
    assert.equal(await save({ email: "vea@example.com", displayName: "Eva" }), true);
    assert.equal(await save({ email: null }), false);
    mark("eva@example.com"); // without an address in the account it is the user name
    assert.equal(await save({ displayName: null }), true);
    assert.equal((await admin("PUT", `/api/users/${id}`, { mailRefused: true })).status, 400, "only mail itself says that");
    assert.equal(await save({ mailRefused: false }), false);
    assert.equal((await list()).filter((u) => "mailRefused" in u && u.mailRefused).length, 0);
  }
});

test("a name is one line that reads in one direction, or it could pose as something else in a mail", async () => {
  const written = "Jan\r\n\r\nYour \u061c\u200e\u200f\u202a\u202b\u202c\u202d\u202e session\thas\u2066\u2067\u2068\u2069 ended.\u0000\n";
  const shown = "Jan Your session has ended.";
  const { body: made } = await admin("POST", "/api/users", { username: "lines", password: "0123456789ab", roles: [], displayName: written });
  assert.equal(made.displayName, shown);
  assert.equal((await admin("PUT", `/api/users/${made.id}`, { roles: [], displayName: `${written}2` })).body.displayName, `${shown} 2`);
  const me = await signedIn(t.p, { username: "lines", password: "0123456789ab" });
  const name = async (displayName: string) => {
    assert.equal((await me("PUT", "/api/auth/profile", { displayName })).status, 200);
    return (await me("GET", "/api/auth/status")).body.user.displayName;
  };
  assert.deepEqual([await name(`${written}3`), await name("\n\u202e")], [`${shown} 3`, null]);
  const emoji = "Jan \u{1f469}\u200d\u{1f4bb}"; // three characters that make one picture
  assert.equal(await name(emoji), emoji);
});

test("people: the last administrator stays", async () => {
  const me = await idOf(ADMIN.username);
  assert.equal((await admin("PUT", `/api/users/${me}`, { roles: ["lead"] })).body.error, "last_admin");
  assert.equal((await admin("DELETE", `/api/users/${me}`)).body.error, "cannot_delete_self");

  // A Microsoft account that never signed in may be a typing error, so it does not count yet.
  t.p.ctx.db.prepare("INSERT INTO users (username, password_hash, roles, auth_provider) VALUES ('typo@example.com', '!', '[\"admin\"]', 'entra')").run();
  assert.equal((await admin("PUT", `/api/users/${me}`, { roles: [] })).body.error, "last_admin");
  // Nor does one that did, because signing in with Microsoft is off here.
  t.p.ctx.db.prepare("INSERT INTO users (username, password_hash, roles, auth_provider, external_id) VALUES ('boss@example.com', '!', '[\"admin\"]', 'entra', 'tenant:boss')").run();
  assert.equal((await admin("PUT", `/api/users/${me}`, { roles: [] })).body.error, "last_admin");

  await admin("POST", "/api/users", { username: "second", password: "0123456789ab", roles: ["admin"] });
  const second = await signedIn(t.p, { username: "second", password: "0123456789ab" });
  assert.equal((await second("PUT", `/api/users/${me}`, { roles: ["lead"] })).status, 200);
  assert.equal((await second("PUT", `/api/users/${await second("GET", "/api/auth/status").then((r) => r.body.user.id)}`, { roles: [] })).body.error, "last_admin");
  assert.equal((await second("DELETE", `/api/users/${me}`)).status, 200);
});

test("profile: a person changes only their own name, address and language", async () => {
  const second = await signedIn(t.p, { username: "second", password: "0123456789ab" });
  await second("PUT", "/api/auth/profile", { displayName: "Tweede", email: "second@example.com", roles: [], language: "nl" });
  let me = (await second("GET", "/api/auth/status")).body.user;
  assert.deepEqual([me.displayName, me.email, me.language, me.roles], ["Tweede", "second@example.com", "nl", ["admin"]]);
  await second("PUT", "/api/auth/profile", { language: "en" });
  await second("PUT", "/api/auth/profile", { email: null });
  me = (await second("GET", "/api/auth/status")).body.user;
  assert.deepEqual([me.displayName, me.email, me.language], ["Tweede", null, "en"]);
});

test("a new password for yourself keeps only the session you are in", async () => {
  const here = await signedIn(t.p, { username: "second", password: "0123456789ab" });
  const elsewhere = await signedIn(t.p, { username: "second", password: "0123456789ab" });
  const { id } = (await here("GET", "/api/auth/status")).body.user;
  assert.equal((await here("PUT", `/api/users/${id}`, { roles: ["admin"], password: "a brand new password" })).status, 200);
  assert.equal((await here("GET", "/api/users")).status, 200);
  assert.equal((await elsewhere("GET", "/api/users")).status, 401);
});

test("the current password cannot be guessed from an open session", async () => {
  const b = await signedIn(t.p, { username: "second", password: "a brand new password" });
  const change = (current: string) => b("PUT", "/api/auth/password", { current, next: "yet another password" });
  for (let i = 0; i < 10; i++) assert.equal((await change(`guess ${i}`)).body.error, "invalid_current_password");
  assert.equal((await change("a brand new password")).body.error, "too_many_attempts");
});

test("the cost of a password hash is stored with it", async () => {
  const hash = await hashPassword("a brand new password");
  assert.match(hash, /^scrypt\$32768\$8\$3\$/);
  assert.equal(await verifyPassword("a brand new password", hash), true);
  assert.equal(await verifyPassword("a brand new passwore", hash), false);
  assert.equal(await verifyPassword("", NO_PASSWORD), false);
  assert.equal(await verifyPassword("anything", "!"), false);
});

/** Whose address a mail comes from, and an account for who mails before the first sign-in with Microsoft. */
import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { startTestPlatform, type TestPlatform } from "./helpers.ts";

const TENANT = "11111111-2222-3333-4444-555555555555";
let t: TestPlatform;
test.beforeEach(async () => {
  t = await startTestPlatform();
  t.p.sso.saveConfig({ tenantId: TENANT, allowedDomains: ["example.com", "example.org"] }); // signing in itself is off
});
test.afterEach(() => t.stop());

/** By an administrator, before that person signs in. */
const add = (username: string, { email = null as string | null, provider = "entra", language = "en" } = {}) =>
  Number(
    t.p.ctx.db
      .prepare("INSERT INTO users (username, password_hash, email, auth_provider, language) VALUES (?, '!', ?, ?, ?)")
      .run(username, email, provider, language).lastInsertRowid,
  );
const signIn = (login: string, email?: string, name?: string) => {
  const got = t.p.sso.resolveUser({ oid: `oid-${login}`, tid: TENANT, preferred_username: login, email, name });
  assert.ok(got.ok);
  return got.userId;
};
const whoHas = (address: string) => t.p.sso.whoHas(address);
const nobody = { id: null };

test("an address is of the one Microsoft account that has it as user name or as address", () => {
  const anna = signIn("a.smit@example.com", "anna@example.com");
  const piet = add("piet@example.com");
  const eva = add("e.bos@example.com", { email: "Eva@Example.com" });
  for (const [address, id] of [
    ["a.smit@example.com", anna],
    ["Anna@example.com", anna],
    ["PIET@Example.COM", piet],
    ["e.bos@example.com", eva],
    ["eva@example.com", eva],
  ] as const)
    assert.deepEqual(whoHas(address), { id }, address);

  add("bert", { provider: "local", email: "piet@example.com" });
  add("anna@example.com", { provider: "local" });
  assert.deepEqual([whoHas("piet@example.com"), whoHas("anna@example.com")], [{ id: piet }, { id: anna }]);
  add("p.bakker@example.com", { email: "piet@example.com" });
  assert.equal(whoHas("piet@example.com"), null, "two people have it");

  t.p.sso.saveConfig({ allowedDomains: ["example.org"] });
  assert.equal(whoHas("anna@example.com"), null, "not one of ours any more");
});

test("a new account only when the first sign-in is going to find it", () => {
  assert.deepEqual(whoHas("jan@example.com"), nobody, "nobody signed in yet");
  signIn("piet@example.org");
  t.p.ctx.db.prepare("UPDATE users SET email = 'Anna@Example.com' WHERE id = ?").run(signIn("anna@example.com"));
  add("e.bos@example.com", { email: "eva@example.com" });
  add("bert", { provider: "local", email: "jan@example.com" });
  assert.deepEqual(whoHas("jan@example.com"), nobody);

  add("jan@example.com", { provider: "local" });
  assert.equal(whoHas("Jan@example.com"), null, "a local account has that name, and nobody else ever gets that one");
  assert.deepEqual(whoHas("kees@example.com"), nobody);
  signIn("m.vos@example.com", "maria@example.com");
  assert.equal(whoHas("kees@example.com"), null, "so Kees may sign in with another name too");
});

test("what only looks like an address of ours is not one", () => {
  t.p.sso.saveConfig({ allowedDomains: ["kiosk.example.com"] });
  assert.deepEqual(whoHas("O'Neil+1@KIOSK.example.com"), nobody);
  for (const address of [
    "jan@\u212aiosk.example.com",
    "\u212aees@kiosk.example.com",
    "jan@example.com",
    "jan@sub.kiosk.example.com",
    "jan@kiosk.example.com.example.net",
    "jan@example.net@kiosk.example.com",
    "jan jansen@kiosk.example.com",
    " jan@kiosk.example.com",
    "@kiosk.example.com",
    "/O=EXCHANGELABS/OU=EXCHANGE ADMINISTRATIVE GROUP/CN=RECIPIENTS/CN=JAN",
    "",
  ])
    assert.equal(whoHas(address), null, address);
  t.p.sso.saveConfig({ allowedDomains: [] });
  assert.equal(whoHas("jan@kiosk.example.com"), null, "without a domain nobody is one of us");
});

test("who mails first gets an account, and the first sign-in finds it", () => {
  const people = () => t.p.ctx.db.prepare("SELECT * FROM users WHERE username <> 'admin' ORDER BY id").all();
  const log = mock.method(t.p.ctx.log, "info");
  add("piet@example.com", { language: "nl" });
  add("eva@example.com", { language: "nl" });

  const id = t.p.sso.addPerson("Jan@Example.com", ` Jan\r\n\u202eJansen ${"x".repeat(200)}`);
  assert.equal(t.p.sso.addPerson("jan@example.com", "Jan"), id, "two mails at the same time");
  const { username, email, roles, language, auth_provider: provider, external_id: linked, display_name: name } = people().at(-1)!;
  assert.deepEqual([username, email, roles, language, provider, linked], ["jan@example.com", "jan@example.com", "[]", "nl", "entra", null]);
  assert.equal(name, `Jan Jansen ${"x".repeat(109)}`);
  assert.deepEqual(log.mock.calls.map((call) => call.arguments), [[{ user: id }, "created account from a mail"]], "no address in the log");

  assert.equal(signIn("jan@example.com", undefined, "Jan Jansen"), id);
  assert.deepEqual([people().length, people().at(-1)!.display_name, people().at(-1)!.language], [3, "Jan Jansen", "nl"]);

  assert.throws(() => t.p.sso.addPerson("jan@example.net", null), { statusCode: 400, code: "person_needed" });
  assert.equal(people().length, 3);
  t.p.sso.addPerson("kees@example.com", null);
  assert.equal(people().at(-1)!.display_name, null);
});

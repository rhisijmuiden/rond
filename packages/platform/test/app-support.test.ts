/** What the platform offers an app: transactions, hearing about people, the public address, headers on mail. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { isStaff, requireStaff } from "../src/index.ts";
import { signedIn, signedInAs, startTestPlatform, type TestPlatform } from "./helpers.ts";
import { smtpMockConfig, startSmtpMock } from "./smtp-mock.ts";

let t: TestPlatform;
let fail = false;
const heard: string[] = [];
const rolesOfJan = () => (t.p.ctx.db.prepare("SELECT roles FROM users WHERE username = 'jan'").get() as { roles: string } | undefined)?.roles;

test.before(async () => {
  t = await startTestPlatform({
    register: (server, platform) => {
      server.get("/api/test/staff", async (req) => (requireStaff(req), { ok: true }));
      platform.onPeopleChanged(() => {
        heard.push(String(rolesOfJan()));
        if (fail) throw new Error("the app could not do its part");
      });
    },
  });
});
test.after(() => t.stop());

test("staff is everyone with a role", async () => {
  for (const [who, status] of [[[], 403], [["fixer"], 200], [["lead"], 200], [["admin"], 200]] as const) {
    assert.equal((await (await signedInAs(t.p, [...who], `staff-${who[0] ?? "none"}`))("GET", "/api/test/staff")).status, status, String(who));
  }
  assert.equal(isStaff(null), false);
  assert.equal(isStaff({ roles: [] }), false);
});

test("the app hears about other roles and about a deletion, not about other changes", async () => {
  const admin = await signedIn(t.p);
  const { id } = (await admin("POST", "/api/users", { username: "jan", password: "0123456789ab", roles: ["fixer"] })).body;
  await admin("PUT", `/api/users/${id}`, { roles: ["fixer"], displayName: "Jan" });
  assert.deepEqual(heard, []);
  await admin("PUT", `/api/users/${id}`, { roles: ["lead"] });
  assert.deepEqual(heard.splice(0), ['["lead"]']);

  fail = true;
  assert.equal((await admin("PUT", `/api/users/${id}`, { roles: [] })).status, 500);
  assert.equal((await admin("DELETE", `/api/users/${id}`)).status, 500);
  assert.equal(rolesOfJan(), '["lead"]', "all of it or nothing");
  fail = false;
  heard.length = 0;

  await admin("DELETE", `/api/users/${id}`);
  assert.deepEqual([heard, rolesOfJan()], [["[]"], undefined], "still there without roles when the app hears it");
});

test("transaction: rolls back, and joins the one it is called in", () => {
  const { db, settings } = t.p.ctx;
  assert.equal(db.transaction(() => (settings.set("test", 1), db.transaction(() => (settings.set("test", 2), "done")))), "done");
  assert.throws(
    () =>
      db.transaction(() => {
        db.transaction(() => settings.set("test", 3));
        throw new Error("stop");
      }),
    /stop/,
  );
  assert.equal(settings.get("test", 0), 2);
  assert.equal(db.isTransaction, false);
});

test("public address: null until it is filled in", () => {
  assert.equal(t.p.publicUrl(), null);
  t.p.sso.saveConfig({ publicUrl: "https://rond.example.com/" });
  assert.equal(t.p.publicUrl(), "https://rond.example.com");
});

test("mail: extra headers are sent along", async () => {
  const smtp = await startSmtpMock();
  try {
    assert.equal(t.p.mail.isEnabled, false);
    t.p.mail.saveConfig(smtpMockConfig(smtp));
    assert.equal(t.p.mail.isEnabled, true);
    await t.p.mail.send({ to: "jan@example.com", subject: "Hello", text: "Hi", headers: { "Auto-Submitted": "auto-generated" } });
    assert.deepEqual(smtp.mails[0]!.to, ["jan@example.com"]);
    assert.match(smtp.mails[0]!.raw, /^Auto-Submitted: auto-generated\r$/m);
  } finally {
    await smtp.close();
  }
});

/** What the platform offers an app: transactions, hearing about people, the public address, sending mail. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { isStaff, mailFailure, requireStaff } from "../src/index.ts";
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

test("transaction: all or nothing, also for a part of a larger one", () => {
  const { db, settings } = t.p.ctx;
  const value = () => settings.get("test", 0);
  assert.equal(db.transaction(() => (settings.set("test", 1), db.transaction(() => (settings.set("test", 2), "done")))), "done");
  assert.throws(
    () =>
      db.transaction(() => {
        db.transaction(() => settings.set("test", 3));
        throw new Error("stop");
      }),
    /stop/,
  );
  assert.equal(value(), 2);

  // Only the part that failed is undone when the caller goes on without it.
  db.transaction(() => {
    settings.set("test", 4);
    assert.throws(() =>
      db.transaction(() => {
        settings.set("test", 5);
        throw new Error("stop");
      }),
    );
    assert.equal(value(), 4);
  });
  assert.deepEqual([value(), db.isTransaction], [4, false]);

  // An error that SQLite only finds at the end: this session belongs to nobody.
  const orphan = () => db.exec("PRAGMA defer_foreign_keys = ON; INSERT INTO sessions VALUES ('x', 999, 0, 0)");
  assert.throws(() => db.transaction(() => (settings.set("test", 6), orphan())), /FOREIGN KEY/);
  assert.deepEqual([value(), db.isTransaction], [4, false]);
});

test("public address: null until it is filled in", () => {
  assert.equal(t.p.publicUrl(), null);
  t.p.sso.saveConfig({ publicUrl: "https://rond.example.com/" });
  assert.equal(t.p.publicUrl(), "https://rond.example.com");
});

test("mail: extra headers, an id, a date and what it answers are sent along", async () => {
  const smtp = await startSmtpMock();
  try {
    assert.equal(t.p.mail.isEnabled, false);
    t.p.mail.saveConfig({ ...smtpMockConfig(smtp), replyTo: "help@example.com" });
    assert.equal(t.p.mail.isEnabled, true);
    const mail = { to: "jan@example.com", subject: "Hello", text: "Hi" };
    const answer = { replyTo: "support@example.com", inReplyTo: "<3c4d@example.com>", references: "<1a2b@example.com> <3c4d@example.com>" };
    await t.p.mail.send({ ...mail, ...answer, headers: { "Auto-Submitted": "auto-generated" }, id: "1a2b", date: new Date("2026-01-01T12:00:00Z") });
    assert.deepEqual(smtp.mails[0]!.to, ["jan@example.com"]);
    for (const line of ["Auto-Submitted: auto-generated", "Message-ID: <1a2b@example.com>", "Date: Thu, 01 Jan 2026 12:00:00 +0000", "Reply-To: support@example.com", "In-Reply-To: <3c4d@example.com>", "References: <1a2b@example.com> <3c4d@example.com>"])
      assert.ok(smtp.mails[0]!.raw.split("\r\n").includes(line), line);
    await t.p.mail.send({ ...mail, replyTo: undefined });
    assert.match(smtp.mails[1]!.raw, /^Reply-To: help@example\.com\r$/m, "the one of the settings");
    assert.doesNotMatch(smtp.mails[1]!.raw, /^(In-Reply-To|References):/m);
  } finally {
    await smtp.close();
  }
});

test("mail: an alert and the test mail have an id like the others, each its own", async () => {
  const smtp = await startSmtpMock();
  try {
    t.p.mail.saveConfig({ ...smtpMockConfig(smtp), alertRecipients: ["jan@example.com"] });
    await t.p.mail.alert("Backup FAILED", "The disk is full.");
    await (await signedIn(t.p))("POST", "/api/settings/mail/test", { to: "jan@example.com" });
    const ids = smtp.mails.map(({ raw }) => /^Message-ID: <([0-9a-f]{32})@example\.com>\r$/m.exec(raw)?.[1]);
    assert.equal(new Set(ids.filter(Boolean)).size, 2);
  } finally {
    await smtp.close();
  }
});

test("mail: everybody who waits hears that it may work now", async (ctx) => {
  const smtp = await startSmtpMock();
  ctx.after(() => smtp.close());
  const heard: string[] = [];
  t.p.mail.onRepaired(() => heard.push("one"));
  t.p.mail.onRepaired(() => heard.push("two"));
  const admin = await signedIn(t.p);
  const hears = async (question: Promise<{ status: number }>) => [(await question).status, heard.splice(0)];
  assert.deepEqual(await hears(admin("PATCH", "/api/settings/mail", smtpMockConfig(smtp))), [200, ["one", "two"]]);
  assert.deepEqual(await hears(admin("POST", "/api/settings/mail/test", { to: "jan@example.com" })), [200, ["one", "two"]]);
  assert.deepEqual(await hears(admin("PATCH", "/api/settings/sso", { clientId: "another app" })), [200, ["one", "two"]], "mail can go through the same app");
  smtp.refuse = true;
  assert.deepEqual(await hears(admin("POST", "/api/settings/mail/test", { to: "jan@example.com" })), [200, []], "that did not work");
});

test("mail: one connection for several, and what went wrong with the others", async (ctx) => {
  const smtp = await startSmtpMock();
  t.p.mail.saveConfig(smtpMockConfig(smtp));
  const mail = await t.p.mail.open(300);
  ctx.after(async () => {
    mail.close();
    await smtp.close();
  });
  const send = (to: string) => mail.send({ to, subject: "Hello", text: "Hi" });
  const failure = async (to: string) => mailFailure(await send(to).then(() => assert.fail(`${to} got it`), (err: unknown) => err));
  smtp.answers = {
    "gone@example.com": "550 5.1.1 no such person",
    "full@example.com": "452 4.2.2 mailbox full",
    "elsewhere@example.net": "554 5.7.1 <elsewhere@example.net>: Relay access denied",
    "old@example.net": "550 relay not permitted",
    "ours@example.com": "550 5.1.0 <rond@example.com>: Sender address rejected: User unknown",
    "checks@example.com": "550-Verification failed for <rond@example.com>\r\n550 Sender verify failed",
    "busy@example.com": "421 4.3.2 too many connections",
    "hangs@example.com": "",
  };
  await send("one@example.com");
  assert.equal(await failure("gone@example.com"), "address");
  assert.equal(await failure("full@example.com"), "mail");
  for (const to of ["elsewhere@example.net", "old@example.net", "ours@example.com", "checks@example.com"]) assert.equal(await failure(to), "mail", "an administrator can still allow or repair this");
  smtp.refuse = true;
  assert.equal(await failure("two@example.com"), "mail");
  smtp.refuse = false;
  await send("three@example.com");
  assert.equal(smtp.connections, 1, "still the first one");

  assert.equal(await failure("busy@example.com"), "server");
  await send("four@example.com");
  const started = performance.now();
  assert.equal(await failure("hangs@example.com"), "server");
  assert.ok(performance.now() - started < 5000, "it does not wait for ever");
  await send("five@example.com");
  assert.deepEqual(smtp.mails.map((m) => m.to), ["one", "three", "four", "five"].map((name) => [`${name}@example.com`]));

  assert.equal(mail.outdated, false);
  t.p.mail.saveConfig({ ...smtpMockConfig(smtp), fromAddress: "Rond <rond@example.com>" });
  assert.equal(mail.outdated, true);
  await assert.rejects(t.p.mail.send({ to: "one@example.com", subject: "Hello", text: "Hi" }), (err) => /sender/i.test(String(err)) && mailFailure(err) === "mail");
});

test("mail: the test button has a code for a mail server that takes too long, and for none at all", async (ctx) => {
  const smtp = await startSmtpMock();
  smtp.answers = { "hangs@example.com": "" };
  const admin = await signedIn(t.p);
  const answer = async (config: object) => (await admin("POST", "/api/settings/mail/test", { to: "hangs@example.com", config })).body;
  const { timeout } = AbortSignal;
  const limits: number[] = [];
  ctx.mock.method(AbortSignal, "timeout", (ms: number) => (limits.push(ms), timeout.call(AbortSignal, 50)));
  try {
    assert.deepEqual(await answer(smtpMockConfig(smtp)), { ok: false, error: "mail_timeout" });
    assert.deepEqual(limits, [30_000]);
    assert.deepEqual(await answer({ ...smtpMockConfig(smtp), host: "" }), { ok: false, error: "mail_not_configured" });
  } finally {
    await smtp.close();
  }
});

test("mail: nobody there is the mail server, not the mail", async () => {
  const smtp = await startSmtpMock();
  await smtp.close();
  t.p.mail.saveConfig(smtpMockConfig(smtp));
  await assert.rejects(t.p.mail.send({ to: "one@example.com", subject: "Hello", text: "Hi" }), (err) => mailFailure(err) === "server");
});

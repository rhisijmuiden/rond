/** Mail through Microsoft 365: the app that people sign in with sends it, from a mailbox. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { mailFailure } from "../src/index.ts";
import { startGraphMock, type GraphMock } from "./graph-mock.ts";
import { signedIn, startTestPlatform, type TestPlatform } from "./helpers.ts";
import { smtpMockConfig, startSmtpMock } from "./smtp-mock.ts";

const APP = { tenantId: "11111111-2222-3333-4444-555555555555", clientId: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee", clientSecret: "the secret of the app" };
const SETTINGS = { enabled: true, via: "microsoft", mailbox: "support@example.com" };
const mail = { to: "jan@example.com", subject: "Hello", text: "Hi\nJan" };
let t: TestPlatform;
let graph: GraphMock;

test.beforeEach(async () => {
  [t, graph] = [await startTestPlatform(), await startGraphMock()];
  Object.assign(process.env, { ROND_SSO_AUTHORITY: `${graph.base}/login`, ROND_GRAPH_URL: `${graph.base}/graph/v1.0` });
  t.p.sso.saveConfig(APP); // signing in with Microsoft itself is off
  t.p.mail.saveConfig(SETTINGS);
});
test.afterEach(async () => {
  await t.stop();
  await graph.close();
});

/** What went wrong with a mail: the message, and what that means for the next attempt. */
const failure = () => t.p.mail.send(mail).then(() => null, (err: Error) => [err.message, mailFailure(err)]);

test("the mail arrives as nodemailer makes it, from the mailbox", async () => {
  const smtp = { host: "mail.example.com", fromAddress: "rond@example.com", auth: { username: "rond", password: "old password" }, dkim: { enabled: true, domain: "example.com", selector: "rond", privateKey: "no key at all" } };
  t.p.mail.saveConfig({ ...SETTINGS, ...smtp, mailbox: "o'brien@example.com", fromName: "Rond", replyTo: "help@example.com" });
  const sent = await t.p.mail.send({ ...mail, subject: "Geluid op één", html: "<p>Hi</p>", headers: { "X-Auto-Response-Suppress": "OOF, AutoReply" }, id: "1a2b", date: new Date("2026-12-25T12:00:00Z") });
  assert.deepEqual(graph.signIns, [Object.values(APP)]);
  assert.deepEqual([graph.mails.length, graph.mails[0]!.mailbox, graph.mails[0]!.type, sent.messageId], [1, "o'brien@example.com", "text/plain", "<1a2b@example.com>"]);
  const { raw } = graph.mails[0]!;
  for (const line of ["From: Rond <o'brien@example.com>", "To: jan@example.com", "Reply-To: help@example.com", "Message-ID: <1a2b@example.com>", "Date: Fri, 25 Dec 2026 12:00:00 +0000", "Subject: =?UTF-8?Q?Geluid_op_=C3=A9=C3=A9n?=", "X-Auto-Response-Suppress: OOF, AutoReply"])
    assert.ok(raw.includes(`${line}\r\n`), `${line} in ${raw}`);
  assert.match(raw, /\r\nContent-Type: multipart\/alternative;[^]*\r\n\r\nHi\r\nJan\r\n[^]*<p>Hi<\/p>/);
  assert.doesNotMatch(raw, /(?<!\r)\n/, "other mail systems refuse a line feed on its own");
  assert.doesNotMatch(raw, /^DKIM-Signature/m);

  const { host, fromAddress, auth, dkim } = t.p.mail.getConfig();
  assert.deepEqual([host, fromAddress, auth.password, dkim.privateKey], ["mail.example.com", "rond@example.com", "old password", "no key at all"], "for who goes back to the mail server");
});

test("one token for every mail, until five minutes before it ends or until the app changes", async ({ mock }) => {
  mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-25T12:00:00Z") });
  const connection = await t.p.mail.open();
  await Promise.all([connection.send(mail), connection.send(mail), t.p.mail.send(mail)]);
  mock.timers.tick(54 * 60_000);
  await connection.send(mail);
  assert.equal(graph.signIns.length, 1);
  mock.timers.tick(2 * 60_000);
  await connection.send(mail);
  assert.equal(graph.signIns.length, 2);

  t.p.sso.saveConfig({ ...APP, clientSecret: "another secret" });
  await connection.send(mail);
  assert.deepEqual([graph.signIns.length, graph.signIns[2]![2], graph.mails.length], [3, "another secret", 6]);
});

test("a token that is refused is replaced, once for each mail: it ended, or somebody has just given permission", async () => {
  await t.p.mail.send(mail);
  for (const [i, status] of [401, 403].entries()) {
    graph.validAccess.clear();
    graph.oldTokenSays = [status, { error: { code: "ErrorAccessDenied" } }];
    assert.equal(await failure(), null);
    assert.deepEqual([graph.signIns.length, graph.mails.length], [i + 2, i + 2]);
  }
  for (const [i, status] of [401, 403].entries()) {
    graph.mailSays = [status, { error: { code: "InvalidAuthenticationToken", message: "Access token has expired or is not yet valid." } }];
    assert.notEqual(await failure(), null);
    assert.equal(graph.signIns.length, 4 + 2 * i, "another one does not help either");
  }
});

const login = (error: string, number: number) => ({ error, error_description: `AADSTS${number}: Says Microsoft. Trace ID: 1 Correlation ID: 2 Timestamp: 2026-12-25 12:00:00Z` });
const api = (code: string) => ({ error: { code, message: "Says Microsoft." } });
/** What the login or sendMail answers, the message that comes of it, and what that means for the next attempt. */
const ANSWERS: ["loginSays" | "mailSays", number, unknown, string, ReturnType<typeof mailFailure>][] = [
  ["loginSays", 401, login("invalid_client", 7000215), "mail_app_secret", "server"],
  ["loginSays", 401, login("invalid_client", 7000222), "mail_app_secret", "server"],
  ["loginSays", 401, { error: "invalid_client" }, "mail_app_secret", "server"],
  ["loginSays", 400, login("unauthorized_client", 700016), "mail_app_unknown", "server"],
  ["loginSays", 400, login("invalid_request", 90002), "mail_app_unknown", "server"],
  ["loginSays", 401, login("unauthorized_client", 7000112), "unauthorized_client: AADSTS7000112: Says Microsoft.", "server"],
  ["loginSays", 503, "<h1>Busy</h1>", "HTTP 503", "server"],
  ["loginSays", 200, { access_token: "half a\ntoken" }, "HTTP 200", "server"],
  ["mailSays", 403, api("ErrorAccessDenied"), "mail_app_denied", "server"],
  ["mailSays", 401, api("NoPermissionsInAccessToken"), "mail_app_denied", "server"],
  ["mailSays", 404, api("ResourceNotFound"), "mail_app_mailbox", "server"],
  ["mailSays", 400, api("ErrorInvalidUser"), "mail_app_mailbox", "server"],
  ["mailSays", 400, api("ErrorNonExistentMailbox"), "mail_app_mailbox", "server"],
  ["mailSays", 400, api("MailboxNotEnabledForRESTAPI"), "mail_app_mailbox", "server"],
  ["mailSays", 403, api("ErrorGroupIsUsedInNonGroupURI"), "mail_app_mailbox", "server"],
  ["mailSays", 403, api("ErrorQuotaExceeded"), "ErrorQuotaExceeded: Says Microsoft.", "server"],
  ["mailSays", 429, api("ApplicationThrottled"), "ApplicationThrottled: Says Microsoft.", "server"],
  ["mailSays", 503, "<h1>Busy</h1>", "HTTP 503", "server"],
  ["mailSays", 200, "<h1>Welcome</h1>", "HTTP 200", "server"],
  ["mailSays", 400, api("ErrorInvalidRecipients"), "ErrorInvalidRecipients: Says Microsoft.", "address"],
  ["mailSays", 400, api("ErrorMimeContentInvalid"), "ErrorMimeContentInvalid: Says Microsoft.", "mail"],
  ["mailSays", 400, "<h1>Bad request</h1>", "HTTP 400", "mail"],
];

test("what Microsoft says: a code when an administrator can do something about it, and never a secret or a token", async () => {
  const admin = await signedIn(t.p);
  t.p.mail.saveConfig({ ...SETTINGS, alertRecipients: ["jan@example.com"] });
  const log: string[] = [];
  const logger = t.p.ctx.log as unknown as Record<symbol, { write: (line: string) => void }>;
  logger[Object.getOwnPropertySymbols(logger).find((s) => s.description === "pino.stream")!]!.write = (line) => void log.push(line);
  t.p.ctx.log.level = "info";
  for (const [who, status, body, message, meaning] of ANSWERS) {
    Object.assign(graph, { loginSays: null, mailSays: null, [who]: [status, body] });
    t.p.sso.saveConfig({ ...APP, clientSecret: `${APP.clientSecret} ${log.length}` }); // so it asks for another token
    assert.deepEqual(await failure(), [message, meaning]);
    const test = await admin("POST", "/api/settings/mail/test", { to: "jan@example.com" });
    assert.deepEqual([test.status, test.body], [200, { ok: false, error: message }]);
    if (who === "loginSays") {
      const page = await admin("GET", "/api/settings/mail/microsoft");
      assert.deepEqual([page.status, page.body], [502, { error: message.startsWith("mail_") ? message : "mail_app_failed", message }]);
    }
    await t.p.mail.alert("Backup FAILED", "The disk is full.");
  }
  for (const text of ["test mail not sent", "failed to send alert mail"]) assert.equal(log.filter((line) => line.includes(text)).length, ANSWERS.length);
  assert.match(log.join(), /AADSTS7000215: Says Microsoft\./, "what is behind the code");
  for (const secret of [APP.clientSecret, "half a", ...graph.validAccess]) assert.ok(!log.join().includes(secret), secret);
});

test("too slow or not there: the next mail will run into the same", async () => {
  const slow = async () => (await t.p.mail.open(50)).send(mail).then(() => null, (err: Error & { code?: string }) => [err.code, mailFailure(err)]);
  graph.mailSays = [];
  assert.deepEqual(await slow(), ["EABORT", "server"]);
  graph.loginSays = [];
  t.p.sso.saveConfig({ ...APP, clientSecret: "another secret" });
  assert.deepEqual(await slow(), ["EABORT", "server"], "while it waits for a token");

  Object.assign(graph, { mailSays: null, loginSays: null });
  t.p.sso.saveConfig(APP);
  assert.equal(await failure(), null);
  await graph.close();
  for (const clientSecret of [APP.clientSecret, "a third secret"]) {
    t.p.sso.saveConfig({ ...APP, clientSecret }); // with a token already, and without one
    const [message, meaning] = (await failure())!;
    assert.match(message!, /ECONNREFUSED/);
    assert.equal(meaning, "server");
  }
});

test("the page gets what its commands need, and what the app may do right now", async () => {
  const admin = await signedIn(t.p);
  const page = async () => {
    const { status, body } = await admin("GET", "/api/settings/mail/microsoft");
    return [status, body];
  };
  graph.claims = { oid: "the object id", roles: ["User.Read.All"] };
  assert.deepEqual(await page(), [200, { clientId: APP.clientId, objectId: "the object id", everyMailbox: false }]);
  graph.claims = { oid: "the object id", roles: ["User.Read.All", "Mail.Send"] };
  assert.deepEqual(await page(), [200, { clientId: APP.clientId, objectId: "the object id", everyMailbox: true }]);
  graph.claims = null;
  assert.deepEqual(await page(), [200, { clientId: APP.clientId, objectId: null, everyMailbox: false }]);
  for (const missing of ["tenantId", "clientId", "clientSecret"]) {
    t.p.sso.saveConfig({ ...APP, [missing]: "" });
    assert.deepEqual([await page(), await failure()], [[400, { error: "mail_needs_app", message: "mail_needs_app" }], ["mail_needs_app", "server"]]);
  }
  assert.equal(graph.signIns.length, 3);
});

test("settings: Microsoft needs a mailbox, and the mail server sends from its own address, before that choice and after it", async () => {
  const admin = await signedIn(t.p);
  for (const mailbox of ["", "support"]) {
    const { status, body } = await admin("PUT", "/api/settings/mail", { ...SETTINGS, mailbox, fromAddress: "rond@example.com" });
    assert.deepEqual([status, body.issues.map((i: { path: string[]; message: string }) => [i.path, i.message])], [400, [[["mailbox"], "mail_needs_mailbox"]]]);
  }
  assert.equal(t.p.mail.getConfig().mailbox, SETTINGS.mailbox);

  const smtp = await startSmtpMock();
  try {
    t.p.ctx.settings.set("mail", smtpMockConfig(smtp)); // from before there was a choice
    await t.p.mail.send(mail);
    t.p.mail.saveConfig({ ...smtpMockConfig(smtp), mailbox: SETTINGS.mailbox });
    await t.p.mail.send(mail);
    assert.deepEqual([smtp.mails.map(({ raw }) => /^From: (.*)\r$/m.exec(raw)![1]), graph.mails.length], [Array(2).fill("Rond <rond@example.com>"), 0]);
  } finally {
    await smtp.close();
  }
});

/** Mail through OAuth 2.0. Microsoft gives a new refresh token with every answer, and each ends after 90 days. That of Google stays. */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { text } from "node:stream/consumers";
import { test } from "node:test";
import { signedIn, startTestPlatform, type TestPlatform } from "./helpers.ts";
import { smtpMockConfig, startSmtpMock, type SmtpMock } from "./smtp-mock.ts";

let t: TestPlatform;
let smtp: SmtpMock;
/** The refresh tokens that the sign-in service was asked with. */
let asked: string[];
/** What it says. As Microsoft: `renewed-1`, `renewed-2` and so on, each with an access token that the mail server knows. */
let answer: () => unknown;
const microsoft = () => ({ ...google(), refresh_token: `renewed-${asked.length}` });
const google = () => {
  smtp.tokens!.push(`access-${asked.length}`);
  return { access_token: `access-${asked.length}`, expires_in: 3600 };
};
const service = createServer(async (req, res) => {
  const { refresh_token, ...form } = Object.fromEntries(new URLSearchParams(await text(req)));
  assert.deepEqual([req.method, form], ["POST", { grant_type: "refresh_token", client_id: "app", client_secret: "secret" }]);
  asked.push(refresh_token!);
  const body = answer();
  res.end(typeof body === "string" ? body : JSON.stringify(body));
});

test.before(() => new Promise<void>((resolve) => service.listen(0, "127.0.0.1", resolve)));
test.after(() => void service.close());
test.beforeEach(async () => {
  [t, smtp, asked, answer] = [await startTestPlatform(), await startSmtpMock(), [], microsoft];
  smtp.tokens = [];
  t.p.mail.saveConfig(settings());
});
test.afterEach(async () => {
  await t.stop();
  await smtp.close();
});

const settings = (auth = {}) => ({
  ...smtpMockConfig(smtp),
  auth: {
    method: "oauth2",
    username: "rond@example.com",
    oauth2ClientId: "app",
    oauth2ClientSecret: "secret",
    oauth2RefreshToken: "first",
    oauth2TokenUrl: `http://127.0.0.1:${(service.address() as AddressInfo).port}/token`,
    ...auth,
  },
});
const mail = { to: "jan@example.com", subject: "Hello", text: "Hi" };
const stored = () => t.p.mail.getConfig().auth.oauth2RefreshToken;
/** What went wrong with a mail, or null. */
const failure = () => t.p.mail.send(mail).then(() => null, (err: Error & { code: string }) => [err.code, err.message]);

test("the newest refresh token is kept, and the access token for as long as it is valid", async ({ mock }) => {
  mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-25T12:00:00Z") });
  await t.p.mail.send(mail);
  await t.p.mail.send(mail);
  assert.deepEqual([asked, stored()], [["first"], "renewed-1"]);
  assert.doesNotMatch(JSON.stringify(t.p.ctx.settings.get("mail", {})), /renewed/, "encrypted");

  // One connection that goes on for hours, and loses contact in between.
  const connection = await t.p.mail.open();
  await connection.send(mail);
  smtp.answers = { "busy@example.com": "421 4.3.2 too many connections" };
  for (const hour of [1, 2]) {
    mock.timers.tick(3600_000);
    await assert.rejects(connection.send({ ...mail, to: "busy@example.com" }));
    await connection.send(mail);
    assert.deepEqual([asked.at(-1), stored()], [`renewed-${hour}`, `renewed-${hour + 1}`]);
  }
  assert.equal(connection.outdated, false, "nobody has changed the settings");
  t.p.mail.saveConfig(settings({ oauth2RefreshToken: "after signing in again" }));
  assert.equal(connection.outdated, true);
  connection.close();
  assert.deepEqual([asked, smtp.mails.length], [["first", "renewed-1", "renewed-2"], 5]);
});

test("a refresh token that stays, as with Google", async () => {
  answer = google;
  await t.p.mail.send(mail);
  await t.p.mail.send(mail);
  assert.deepEqual([asked, stored()], [["first"], "first"]);
});

test("an access token that the mail server refuses is not used again", async () => {
  await t.p.mail.send(mail);
  smtp.tokens = [];
  assert.deepEqual(await failure(), ["EAUTH", "Invalid login: 535 5.7.3 Authentication unsuccessful"]);
  assert.equal(await failure(), null);
  assert.deepEqual(asked, ["first", "renewed-1"]);

  smtp.tokens = [];
  const admin = await signedIn(t.p);
  const verify = async () => (await admin("POST", "/api/settings/mail/verify", {})).body.ok;
  assert.deepEqual([await verify(), await verify()], [false, true]);

  smtp.tokens = [];
  smtp.likeGoogle = true;
  assert.equal(await failure(), null, "nodemailer asks for another one itself");
  assert.deepEqual(asked, ["first", "renewed-1", "renewed-2", "renewed-3"]);
});

test("settings that somebody saves or tries out meanwhile stay as they are", async () => {
  const save = (config: object) => () => (t.p.mail.saveConfig(config), microsoft());
  answer = save({ ...settings({ oauth2RefreshToken: "********" }), fromName: "Another name" });
  await t.p.mail.send(mail);
  assert.deepEqual([t.p.mail.getConfig().fromName, stored()], ["Another name", "renewed-1"]);

  answer = save(settings({ oauth2RefreshToken: "typed in meanwhile" }));
  t.p.mail.saveConfig(settings());
  await t.p.mail.send(mail);
  assert.equal(stored(), "typed in meanwhile");

  answer = microsoft;
  const admin = await signedIn(t.p);
  const res = await admin("POST", "/api/settings/mail/test", { to: mail.to, config: settings({ oauth2RefreshToken: "only a test" }) });
  assert.deepEqual([res.body.ok, asked.at(-1), stored()], [true, "only a test", "typed in meanwhile"]);
});

test("a disk that is full does not stop the mail that says so", async (ctx) => {
  const warnings: unknown[] = [];
  t.p.ctx.log.warn = ((_about: unknown, text: string) => void warnings.push(text)) as typeof t.p.ctx.log.warn;
  ctx.mock.method(t.p.ctx.settings, "set", () => {
    throw new Error("database or disk is full");
  });
  assert.equal(await failure(), null);
  assert.deepEqual([stored(), warnings.length], ["first", 1]);
});

test("no access token: the mail says why", async () => {
  answer = () => ({ error: "invalid_grant", error_description: "AADSTS700082: The refresh token has expired due to inactivity." });
  assert.deepEqual(await failure(), ["EAUTH", "OAuth 2.0: invalid_grant: AADSTS700082: The refresh token has expired due to inactivity."]);
  answer = () => "<h1>Not here</h1>";
  assert.deepEqual(await failure(), ["EAUTH", "OAuth 2.0: HTTP 200"]);
  const gone = await startSmtpMock();
  await gone.close();
  for (const [url, why] of [[`http://127.0.0.1:${gone.port}`, /^OAuth 2\.0: .*ECONNREFUSED/], ["login.example.com", /^OAuth 2\.0: Invalid URL/]] as const) {
    t.p.mail.saveConfig(settings({ oauth2TokenUrl: url }));
    const [code, message] = (await failure())!;
    assert.equal(code, "EAUTH");
    assert.match(message!, why);
  }
  assert.equal(smtp.mails.length, 0);
});

/** Reading the mailbox in Microsoft 365: what Rond asks, and what every answer means. */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { inspect } from "node:util";
import { MailboxTrouble, type ListedMail } from "../src/index.ts";
import { startGraphMock, type Answer, type GraphMock } from "./graph-mock.ts";
import { startTestPlatform, type TestPlatform } from "./helpers.ts";

const APP = { tenantId: "11111111-2222-3333-4444-555555555555", clientId: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee", clientSecret: "the secret of the app" };
const BOX = "support@example.com";
const NOON = Date.parse("2026-12-26T12:00:00Z");
let t: TestPlatform;
let graph: GraphMock;

test.beforeEach(async () => {
  [t, graph] = [await startTestPlatform(), await startGraphMock()];
  Object.assign(process.env, { ROND_SSO_AUTHORITY: `${graph.base}/login`, ROND_GRAPH_URL: `${graph.base}/graph/v1.0` });
  t.p.sso.saveConfig(APP);
});
test.afterEach(async () => {
  await t.stop();
  await graph.close();
  assert.deepEqual(graph.mailbox.mistakes, []);
});

const pages = async (since = "2026-12-26T08:00:00.000Z", pageSize = 50) => {
  const all: ListedMail[][] = [];
  for await (const page of t.p.mail.graph.list(BOX, since, pageSize)) all.push(page);
  return all;
};
/** What somebody who reads gets: the answer, the trouble (code, whether it counts and how long to wait), or "this one" when only this mail is wrong. */
const outcome = (question: Promise<unknown>) =>
  question.catch((err) => (err instanceof MailboxTrouble ? [err.code, err.counts, ...(err.retryAfterS ? [err.retryAfterS] : [])] : "this one"));

test("the five questions", async ({ mock }) => {
  const asked = mock.method(globalThis, "fetch").mock;
  const { graph: rond } = t.p.mail;
  const { id } = graph.mailbox.deliver({ at: NOON, answers: "<1a2b@example.com>", files: [{ name: "a.png", contentType: "image/png", bytes: Buffer.from("a picture"), isInline: true }, { type: "item" }] });
  graph.mailbox.now = () => NOON;
  assert.deepEqual(await rond.inbox(BOX), { total: 1, now: new Date(NOON).toISOString() }, "by the clock of Microsoft");

  const who = { emailAddress: { name: "Jan Jansen", address: "jan@example.com" } };
  const short = { id, internetMessageId: "<AM0PR00MB1@AM0PR00MB0001.EURPRD00.PROD.OUTLOOK.COM>", receivedDateTime: "2026-12-26T12:00:00Z", sentDateTime: "2026-12-26T12:00:00Z", subject: "Geen geluid", from: who };
  const { "@odata.etag": _, ...listed } = (await pages())[0]![0]! as ListedMail & { "@odata.etag": string };
  assert.deepEqual(listed, short);

  const { internetMessageHeaders: lines, singleValueExtendedProperties: properties, ...mail } = (await rond.read(BOX, id))!;
  assert.deepEqual(mail, { ...mail, ...short, sender: who, isDraft: false, body: { contentType: "text", content: "Er is geen geluid." } });
  assert.ok(lines!.some(({ name, value }) => name === "X-MS-Exchange-Organization-AuthAs" && value === "Internal"));
  assert.deepEqual(properties!.map(({ value }) => value), ["IPM.Note", "<1a2b@example.com>", "<1a2b@example.com>"]);

  const [picture, other] = await rond.files(BOX, id);
  assert.deepEqual([picture!.name, picture!.contentType, picture!.isInline, other!.name, other!["@odata.type"]], ["a.png", "image/png", true, null, "#microsoft.graph.itemAttachment"]);
  assert.deepEqual(await rond.file(BOX, id, picture!.id, 9), Buffer.from("a picture"));

  const all = "id,internetMessageId,subject,from,sender,toRecipients,ccRecipients,receivedDateTime,sentDateTime,isDraft,body,internetMessageHeaders";
  assert.deepEqual(graph.mailbox.asked, [
    "/users/support@example.com/mailFolders/inbox?$select=id,totalItemCount",
    "/users/support@example.com/mailFolders/inbox/messages?$filter=receivedDateTime ge 2026-12-26T08:00:00Z&$orderby=receivedDateTime desc&$select=id,internetMessageId,receivedDateTime,sentDateTime,subject,from&$top=50",
    `/users/support@example.com/messages/${id}?$select=${all}&$expand=singleValueExtendedProperties($filter=id eq 'String 0x001A' or id eq 'String 0x1042' or id eq 'String 0x1039')`,
    `/users/support@example.com/messages/${id}/attachments?$select=id,name,contentType,size,isInline`,
    `/users/support@example.com/messages/${id}/attachments/${picture!.id}/$value`,
  ]);
  const [login, ...questions] = asked.calls.map(({ arguments: [url] }) => String(url));
  assert.deepEqual([login!.endsWith("/token"), questions.length], [true, 5]);
  for (const url of questions) assert.ok(url.startsWith(`${graph.base}/graph/v1.0/users/support%40example.com/`), url);
});

test("what comes back on a mail of Rond says which mail that was", async () => {
  t.p.mail.saveConfig({ enabled: true, via: "microsoft", mailbox: BOX });
  await t.p.mail.send({ to: "jan@example.com", subject: "[#12] Eén vraag over geluid in studio 2 en in de kantine", text: "Welke?", html: "<p>Welke microfoon?<br>Café &amp; bar</p>" });
  const { raw } = graph.mails[0]!;
  const id = /^Message-ID: (<[0-9a-f]{32}@example\.com>)\r$/m.exec(raw)![1]!;
  const { mailbox } = graph;
  const came = [mailbox.answer(raw), mailbox.answer(raw, { headers: null }), mailbox.bounce(raw, { parentsIn: "headers" }), mailbox.holiday(raw, { parentsIn: "properties" })];
  const seen = [];
  for (const item of came) {
    const mail = (await t.p.mail.graph.read(BOX, item.id))!;
    const line = mail.internetMessageHeaders?.find(({ name }) => name === "In-Reply-To")?.value;
    const [kind, parent] = mail.singleValueExtendedProperties!;
    seen.push([mail.subject, mail.from!.emailAddress!.address, kind!.value, line, parent?.value]);
    if (item === came[0]) assert.match(mail.body!.content!, /^Het is de rode kabel\.\r\n[^]*\r\nOnderwerp: \[#12\] Eén vraag[^]*\r\nWelke microfoon\?\r\nCafé & bar$/);
  }
  const subject = "[#12] Eén vraag over geluid in studio 2 en in de kantine";
  assert.deepEqual(seen, [
    [`RE: ${subject}`, "jan@example.com", "IPM.Note", id, id],
    [`RE: ${subject}`, "jan@example.com", "IPM.Note", undefined, id],
    [`Onbestelbaar: ${subject}`, "MicrosoftExchange329e71ec88ae4615bbc36ab6ce41109e@example.onmicrosoft.com", "REPORT.IPM.Note.NDR", id, undefined],
    [`Automatisch antwoord: ${subject}`, "jan@example.com", "IPM.Note.Rules.OofTemplate.Microsoft", undefined, id],
  ]);
});

test("the list comes page by page, newest first, from that second on", async () => {
  for (const [subject, at] of [["one", 1], ["too old", -1000], ["three", 3000], ["two", 2000], ["four", 4000]] as const) graph.mailbox.deliver({ subject, at: NOON + at });
  const subjects = (await pages("2026-12-26T12:00:00.700Z", 3)).map((page) => page.map((mail) => mail.subject));
  assert.deepEqual(subjects, [["four", "three", "two"], ["one"]]);
  graph.mailbox.play(/skip=3/, [200, { value: [] }]);
  assert.deepEqual((await pages("2026-12-26T12:00:00Z", 3)).at(-1), [], "somebody took the rest away meanwhile");
});

test("a next page is in the same place, or Rond does not go there with its token", async ({ mock }) => {
  const { id } = graph.mailbox.deliver();
  await pages(); // with a token already
  const asked = mock.method(globalThis, "fetch").mock;
  const here = `${graph.base}/graph/v1.0`;
  const places = [
    [`${graph.base}/graph/v1.0.evil.example/messages`, `${here}/me/drive/root`, `${here}/../beta/users/x/messages`, `http://graph@${graph.base.slice(7)}/graph/v1.0/messages`, "/messages", "nowhere", 5],
    [`${here}/users/${BOX}/messages`, `https://graph.microsoft.com/v1.0/users/${BOX}/attachments`],
  ];
  for (const [i, question] of [() => pages(), () => t.p.mail.graph.files(BOX, id)].entries())
    for (const place of places[i]!) {
      const before = asked.callCount();
      graph.mailbox.play(/./, [200, { value: [], "@odata.nextLink": place }]);
      assert.deepEqual(await outcome(question()), ["mailbox_unreachable", true], String(place));
      assert.equal(asked.callCount() - before, 1);
    }
  graph.mailbox.play(/./, [200, { value: [], "@odata.nextLink": `${here}/users/${BOX}/messages?$select=id` }], Infinity);
  assert.deepEqual(await outcome(pages()), ["mailbox_unreachable", true], "not for ever either");
});

const api = (code: string) => ({ error: { code, message: `The requested user '${BOX}' is invalid.` } });
const busy = ["mailbox_unreachable", true];
/** What Microsoft says, and what that means: for the Inbox and a list, for a mail, and for its files. */
const ANSWERS: [Parameters<GraphMock["mailbox"]["play"]>[1], inbox: unknown, mail: unknown, files?: unknown][] = [
  ["ErrorAccessDenied", ["mailbox_denied", false], ["mailbox_denied", false]],
  [[401], ["mailbox_denied", false], ["mailbox_denied", false]],
  [[401, api("NoPermissionsInAccessToken")], ["mailbox_denied", false], ["mailbox_denied", false]],
  [[403, "<h1>Forbidden</h1>"], ["mailbox_denied", false], ["mailbox_denied", false]],
  ["ErrorGroupIsUsedInNonGroupURI", ["mailbox_missing", false], ["mailbox_missing", false]],
  ["ErrorInvalidUser", ["mailbox_missing", false], ["mailbox_missing", false]],
  ["MailboxNotEnabledForRESTAPI", ["mailbox_missing", false], ["mailbox_missing", false]],
  [[400, api("ErrorMailboxNotSupportedForRESTAPI")], ["mailbox_missing", false], ["mailbox_missing", false]],
  [[404], ["mailbox_missing", false], ["mailbox_missing", false]],
  ["ErrorItemNotFound", ["mailbox_unreachable", false], null, "this one"],
  [[403, api("ErrorSomethingElse")], ["mailbox_denied", false], "this one"],
  [[404, api("ErrorSomethingElse")], ["mailbox_missing", false], "this one"],
  ["ApplicationThrottled", ["mailbox_unreachable", false, 9], ["mailbox_unreachable", false, 9]],
  [[429, "x".repeat(70_000)], ["mailbox_unreachable", false], ["mailbox_unreachable", false]],
  ["BadRequest", ["mailbox_unreachable", false], "this one"],
  ["MethodNotAllowed", ["mailbox_unreachable", false], "this one"],
  ["ErrorInternalServerError", ["mailbox_unreachable", false], "this one"],
  [[408], ["mailbox_unreachable", false], busy],
  [[502], ["mailbox_unreachable", false], busy],
  [[503, "<h1>Busy</h1>", { "retry-after": "120" }], ["mailbox_unreachable", false, 120], ["mailbox_unreachable", true, 120]],
  [[504], ["mailbox_unreachable", false], busy],
  [[503, api("ErrorMailboxMoveInProgress")], ["mailbox_unreachable", false], busy],
  ["line", busy, busy],
];
/** These have status 200. A file can be anything, so there they are right. */
const NO_ANSWERS: Parameters<GraphMock["mailbox"]["play"]>[1][] = ["cut", [200, "<h1>Welcome</h1>"], [200], [200, "null"], [200, { value: [{ subject: "Geen geluid" }] }]];

test("what Microsoft says about the mailbox stops the round, and what it says about one mail does not", async () => {
  const { mailbox } = graph;
  const { id } = mailbox.deliver({ files: [{ bytes: Buffer.from("a file") }] });
  const [file] = await t.p.mail.graph.files(BOX, id);
  const said: string[] = [];
  const get = async (how: (typeof ANSWERS)[number][0], question: () => Promise<unknown>) => {
    mailbox.plays = [{ when: /./, how, times: Infinity }];
    return outcome(question().catch((err) => (said.push(inspect(err, { depth: 9, showHidden: true })), Promise.reject(err))));
  };
  const { graph: mail } = t.p.mail;
  for (const [how, inbox, one, files = one] of ANSWERS) {
    assert.deepEqual(await Promise.all([get(how, () => mail.inbox(BOX)), get(how, pages)]), [inbox, inbox], inspect(how));
    assert.deepEqual(await get(how, () => mail.read(BOX, id)), one, inspect(how));
    assert.deepEqual([await get(how, () => mail.files(BOX, id)), await get(how, () => mail.file(BOX, id, file!.id, 5))], [files, files], inspect(how));
  }
  for (const how of NO_ANSWERS) {
    assert.deepEqual(await get(how, () => mail.inbox(BOX)), ["mailbox_unreachable", false], inspect(how));
    for (const question of [pages, () => mail.read(BOX, id), () => mail.files(BOX, id)]) assert.deepEqual(await get(how, question), busy, inspect(how));
  }
  const status = (how: (typeof ANSWERS)[number][0]) => (mailbox.play(/./, how), mail.inbox(BOX).catch((err: MailboxTrouble) => err.statusCode));
  mailbox.plays = [];
  assert.deepEqual([await status("ErrorInvalidUser"), await status("ErrorAccessDenied")], [400, 502]);
  assert.match(said.join(), /HTTP 403, ErrorAccessDenied, request-id \w{8}-/, "for the log");
  for (const secret of [BOX, encodeURIComponent(BOX), "Geen geluid", "Er is geen", "requested user", APP.clientSecret, ...graph.validAccess]) assert.ok(!said.join().includes(secret), secret);
});

test("sending and reading have one token; after a 401 there is a new one and one more try", async () => {
  const { graph: mail } = t.p.mail;
  t.p.mail.saveConfig({ enabled: true, via: "microsoft", mailbox: BOX });
  await t.p.mail.send({ to: "jan@example.com", subject: "Hello", text: "Hi" });
  await mail.inbox(BOX);
  assert.equal(graph.signIns.length, 1);
  graph.validAccess.clear();
  assert.equal((await mail.inbox(BOX)).total, 0);
  assert.equal(graph.signIns.length, 2);
  graph.mailbox.play(/./, [401], 2);
  assert.deepEqual([await outcome(mail.inbox(BOX)), graph.signIns.length], [["mailbox_denied", false], 3]);
  await mail.inbox(BOX);
  assert.equal(graph.signIns.length, 4, "the last one was no good either");
  graph.mailbox.play(/./, "ErrorAccessDenied");
  assert.deepEqual([await outcome(mail.inbox(BOX)), graph.signIns.length], [["mailbox_denied", false], 4], "what somebody opens in Exchange is not in a token");
});

test("without a token: Microsoft refuses the app, or it is only not there", async ({ mock }) => {
  mock.timers.enable({ apis: ["Date"], now: NOON });
  const { graph: mail } = t.p.mail;
  const says = (error: string, number: number) => ({ error, error_description: `AADSTS${number}: Says Microsoft. Trace ID: 1` });
  const refused: [Answer, string, string, number?][] = [
    [[401, says("invalid_client", 7000215)], "mail_app_secret", "mail_app_secret"],
    [[400, says("unauthorized_client", 700016)], "mail_app_unknown", "mail_app_unknown"],
    [[401, says("unauthorized_client", 7000112)], "mail_app_failed", "unauthorized_client: AADSTS7000112: Says Microsoft."],
    [[503, "<h1>Busy</h1>", { "retry-after": new Date(NOON + 90_000).toUTCString() }], "mailbox_unreachable", "mailbox_unreachable", 90],
    [[429, says("temporarily_unavailable", 90033), { "retry-after": "0" }], "mailbox_unreachable", "mailbox_unreachable"],
    [[200, { access_token: "half a\ntoken" }], "mailbox_unreachable", "mailbox_unreachable"],
  ];
  const trouble = (question: Promise<unknown>) => question.catch((err: MailboxTrouble) => [err instanceof MailboxTrouble, err.statusCode, err.code, err.message, err.retryAfterS, err.counts]);
  for (const [answer, code, message, wait] of refused) {
    graph.loginSays = answer;
    assert.deepEqual(await trouble(mail.read(BOX, "x")), [true, 502, code, message, wait, false]);
    assert.deepEqual(await trouble(mail.opensAll()), [true, 502, code, message, wait, false]);
  }
  t.p.sso.saveConfig({ ...APP, clientSecret: "" });
  assert.deepEqual(await trouble(mail.inbox(BOX)), [true, 400, "mail_needs_app", "mail_needs_app", undefined, false]);
  t.p.sso.saveConfig({ ...APP, clientSecret: "another secret" });
  await graph.close();
  assert.deepEqual(await trouble(mail.inbox(BOX)), [true, 502, "mailbox_unreachable", "mailbox_unreachable", undefined, false]);
});

test("no more than allowed: a page of a list, a mail and a file, whatever Microsoft says about the size", async () => {
  const MB = 1024 * 1024;
  const { graph: mail } = t.p.mail;
  const { id } = graph.mailbox.deliver({ subject: "x".repeat(5 * MB), files: [{ bytes: Buffer.alloc(30 * MB), size: 5 }, { bytes: Buffer.alloc(100) }] });
  const [large, small] = await mail.files(BOX, id);
  // Sizes, because an assertion that fails on 30 MB takes all the memory there is.
  const size = async (file: typeof large, atMost: number) => (await mail.file(BOX, id, file!.id, atMost))?.length ?? null;
  assert.equal(await size(large, 10 * MB), null);
  await mail.inbox(BOX); // two at the same time, when the download did not stop
  assert.deepEqual([await size(small, 99), await size(small, 100)], [null, 100]);
  assert.deepEqual(await outcome(pages().then((all) => all.length)), ["mailbox_unreachable", false]);
  assert.equal((await mail.read(BOX, id))!.subject!.length, 5 * MB);
  const long = graph.mailbox.deliver({ text: "x".repeat(20 * MB) });
  assert.equal(await outcome(mail.read(BOX, long.id).then((all) => typeof all)), "this one");
  graph.mailbox.play(/value$/, [429, "x".repeat(1000)]);
  assert.deepEqual(await outcome(size(small, 100)), ["mailbox_unreachable", false], "too busy is not too large");
});

test("a file that breaks off or cannot be opened", async () => {
  const { graph: mail } = t.p.mail;
  const { id } = graph.mailbox.deliver({ files: [{ bytes: Buffer.alloc(200_000), cut: 100_000 }, { type: "link" }, { fails: ["ErrorInternalServerError"], bytes: Buffer.from("a file") }] });
  const [broken, link, later] = await mail.files(BOX, id);
  const get = (file: typeof broken) => outcome(mail.file(BOX, id, file!.id, 1_000_000));
  assert.deepEqual([await get(broken), await get(link), await get(later), await get(later)], [busy, "this one", "this one", Buffer.from("a file")]);
});

test("a minute for a question and ten for a file, also while the answer comes in", async ({ mock }) => {
  const { graph: mail } = t.p.mail;
  await mail.inbox(BOX); // with a token already
  const limits: number[] = [];
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  mock.method(AbortSignal, "timeout", (ms: number) => (limits.push(ms), timeout(ms / 1000)));
  graph.mailbox.play(/./, [], Infinity);
  assert.deepEqual([await outcome(mail.read(BOX, "x")), await outcome(mail.file(BOX, "x", "y", 5)), limits], [busy, busy, [60_000, 600_000]]);
  const slow = createServer((_req, res) => void res.writeHead(200).write('{ "id":')).listen(0, "127.0.0.1");
  await new Promise((resolve) => slow.once("listening", resolve));
  process.env.ROND_GRAPH_URL = `http://127.0.0.1:${(slow.address() as AddressInfo).port}`;
  assert.deepEqual(await outcome(mail.read(BOX, "x")), busy);
  slow.closeAllConnections();
  slow.close();
});

test("one question at a time, whoever asks", async () => {
  const { graph: mail } = t.p.mail;
  const { id } = graph.mailbox.deliver({ files: [{ bytes: Buffer.alloc(5_000_000) }] });
  const [file] = await mail.files(BOX, id);
  graph.mailbox.play(/inbox\?/, "line");
  const all = await Promise.all([mail.file(BOX, id, file!.id, 5_000_000), outcome(mail.inbox(BOX)), pages(), mail.read(BOX, id), mail.opens("jan@example.com")]);
  assert.deepEqual([all[0]?.length, all[1], all[2].length, all[4]], [5_000_000, busy, 1, false], "one that fails does not stop the next");
});

test("a mail comes without the properties when Microsoft does not give them", async () => {
  const { graph: mail } = t.p.mail;
  const { id } = graph.mailbox.deliver();
  const read = async () => {
    const { singleValueExtendedProperties, internetMessageHeaders } = (await mail.read(BOX, id))!;
    return [!!singleValueExtendedProperties, !!internetMessageHeaders];
  };
  graph.mailbox.play(/expand/, "BadRequest");
  assert.deepEqual([await read(), await read()], [[false, true], [true, true]], "the next one can have them");
  graph.mailbox.play(/./, "BadRequest", 2);
  assert.equal(await outcome(mail.read(BOX, id)), "this one", "it was not about the properties");
  assert.deepEqual(graph.mailbox.asked.map((question) => question.includes("$expand")), [true, false, true, true, false]);
});

test("can the app open other mailboxes too?", async () => {
  const { graph: mail } = t.p.mail;
  const wide = async () => [await mail.opens("jan@example.com"), await mail.opensAll()];
  graph.claims = { roles: ["Mail.Send", "User.Read.All", "MailboxSettings.Read"] };
  assert.deepEqual(await wide(), [false, []]);
  graph.mailbox.open = "all";
  graph.mailbox.now = () => Date.now() + 31 * 60_000; // Exchange has forgotten what the app could do
  assert.deepEqual(await wide(), [true, []]);
  assert.equal(await mail.opens("nobody@example.com"), null);
  assert.equal(graph.mailbox.asked.at(-1), "/users/nobody@example.com/mailFolders/inbox?$select=id", "no more than there is to know");

  const read = ["Mail.Read", "Mail.ReadBasic.All", "Mail.ReadWrite", "Mail-Advanced.ReadWrite.All", "MailboxItem.Read.All"];
  graph.claims = { roles: ["Mail.Send", ...read] };
  assert.deepEqual(await mail.opensAll(), [], "the token is still the old one");
  graph.validAccess.clear();
  assert.deepEqual(await wide(), [true, read]);
  graph.claims = null;
  graph.validAccess.clear();
  assert.deepEqual(await wide(), [true, []]);

  graph.mailbox.play(/./, [503]);
  assert.deepEqual(await outcome(mail.opens("jan@example.com")), ["mailbox_unreachable", false]);
  graph.mailbox.play(/./, [401], 2);
  assert.deepEqual(await outcome(mail.opens("jan@example.com")), ["mailbox_denied", false], "that does not say that the other one is closed");
});

test("a list of files without an end: Rond stops, before its memory is full", async () => {
  const { id } = graph.mailbox.deliver();
  const url = `${graph.base}/graph/v1.0/users/${BOX}/messages/${id}/attachments?$select=id`;
  graph.mailbox.play(/attachments/, [200, { value: Array.from({ length: 100 }, (_, n) => ({ id: String(n) })), "@odata.nextLink": url }], 999);
  assert.equal((await t.p.mail.graph.files(BOX, id)).length, 400);
});

test("not to another place, whatever the answer says", async ({ mock }) => {
  // The secret of the app and the mails that go out do not go along with a redirect either.
  const elsewhere = createServer((req, res) => void (req.resume(), res.writeHead(200).end("{}"))).listen(0, "127.0.0.1");
  await new Promise((resolve) => elsewhere.once("listening", resolve));
  let came = 0;
  elsewhere.on("request", () => came++);
  const away: [number, string, Record<string, string>] = [307, "", { location: `http://127.0.0.1:${(elsewhere.address() as AddressInfo).port}/` }];
  graph.loginSays = away;
  await outcome(t.p.mail.graph.inbox(BOX));
  graph.loginSays = null;
  graph.mailSays = away;
  await t.p.mail.send({ to: "jan@example.com", subject: "x", text: "x" }).catch(() => null);
  graph.mailSays = null;
  elsewhere.close();
  assert.equal(came, 0);

  const { graph: mail } = t.p.mail;
  const { id } = graph.mailbox.deliver();
  graph.mailbox.play(/./, [302, "", { location: `${graph.base}/graph/v1.0/users/${BOX}/messages/${id}?$select=id` }]);
  assert.deepEqual(await outcome(mail.read(BOX, id)), busy);
  assert.equal(graph.mailbox.asked.length, 1);
  const asked = mock.method(globalThis, "fetch").mock;
  await outcome(mail.file(BOX, "a/../b", "c?d", 5));
  await outcome(mail.files(BOX, "a/../b"));
  await outcome(mail.read(BOX, "a/../b"));
  const [file, files, read] = asked.calls.map(({ arguments: [url] }) => String(url).split("/messages/")[1]!);
  assert.deepEqual([file, files!.split("?")[0], read!.split("?")[0]], ["a%2F..%2Fb/attachments/c%3Fd/$value", "a%2F..%2Fb/attachments", "a%2F..%2Fb"]);
});

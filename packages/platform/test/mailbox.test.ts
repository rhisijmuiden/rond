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

test("the five questions", async () => {
  const files = [{ name: "a.png", contentType: "image/png", bytes: Buffer.from("a picture"), isInline: true }, { name: null, type: "item" as const }];
  const { id } = graph.mailbox.deliver({ at: NOON, answers: "<1a2b@example.com>", files });
  const { inbox, read, files: list, file } = Object.fromEntries(["inbox", "read", "files", "file"].map((name) => [name, (t.p.mail.graph as any)[name].bind(t.p.mail.graph, BOX)]));
  assert.deepEqual(await inbox(), { total: 1 });

  const who = { emailAddress: { name: "Jan Jansen", address: "jan@example.com" } };
  const { "@odata.etag": _, ...listed } = (await pages())[0]![0]! as ListedMail & { "@odata.etag": string };
  const short = { id, internetMessageId: "<AM0PR00MB1@AM0PR00MB0001.EURPRD00.PROD.OUTLOOK.COM>", receivedDateTime: "2026-12-26T12:00:00Z", sentDateTime: "2026-12-26T12:00:00Z", subject: "Geen geluid", from: who };
  assert.deepEqual(listed, short);

  const { internetMessageHeaders: lines, singleValueExtendedProperties: properties, ...mail } = await read(id);
  assert.deepEqual(mail, { ...mail, ...short, sender: who, isDraft: false, body: { contentType: "text", content: "Er is geen geluid." } });
  assert.ok(lines.some((line: { name: string; value: string }) => line.name === "X-MS-Exchange-Organization-AuthAs" && line.value === "Internal"));
  assert.deepEqual(properties.map((one: { value: string }) => one.value), ["IPM.Note", "<1a2b@example.com>", "<1a2b@example.com>"]);

  const [picture, other] = await list(id);
  assert.deepEqual([picture.name, picture.contentType, picture.isInline, other.name, other["@odata.type"]], ["a.png", "image/png", true, null, "#microsoft.graph.itemAttachment"]);
  assert.deepEqual(await file(id, picture.id, 9), Buffer.from("a picture"));

  const all = "id,internetMessageId,subject,from,sender,toRecipients,ccRecipients,receivedDateTime,sentDateTime,isDraft,body,internetMessageHeaders";
  assert.deepEqual(graph.mailbox.asked, [
    "/users/support@example.com/mailFolders/inbox?$select=id,totalItemCount",
    "/users/support@example.com/mailFolders/inbox/messages?$filter=receivedDateTime ge 2026-12-26T08:00:00Z&$orderby=receivedDateTime desc&$select=id,internetMessageId,receivedDateTime,sentDateTime,subject,from&$top=50",
    `/users/support@example.com/messages/${id}?$select=${all}&$expand=singleValueExtendedProperties($filter=id eq 'String 0x001A' or id eq 'String 0x1042' or id eq 'String 0x1039')`,
    `/users/support@example.com/messages/${id}/attachments?$select=id,name,contentType,size,isInline`,
    `/users/support@example.com/messages/${id}/attachments/${picture.id}/$value`,
  ]);
  assert.equal(graph.signIns.length, 1);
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
      assert.equal(asked.callCount() - before, asked.calls.filter(({ arguments: [url] }) => String(url).includes("/token")).length && before === 0 ? 2 : 1);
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
  ["ErrorItemNotFound", ["mailbox_missing", false], null, "this one"],
  ["ApplicationThrottled", ["mailbox_unreachable", false, 9], ["mailbox_unreachable", false, 9]],
  [[429, "x".repeat(70_000)], ["mailbox_unreachable", false], ["mailbox_unreachable", false]],
  ["BadRequest", ["mailbox_unreachable", false], "this one"],
  ["MethodNotAllowed", ["mailbox_unreachable", false], "this one"],
  ["ErrorInternalServerError", ["mailbox_unreachable", false], "this one"],
  [[408], ["mailbox_unreachable", false], busy],
  [[502], ["mailbox_unreachable", false], busy],
  [[503, "<h1>Busy</h1>", { "retry-after": "120" }], ["mailbox_unreachable", false, 120], ["mailbox_unreachable", true, 120]],
  [[504], ["mailbox_unreachable", false], busy],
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
  assert.match(said.join(), /HTTP 403, ErrorAccessDenied, request-id \w{8}-/, "for the log");
  for (const secret of [BOX, encodeURIComponent(BOX), "Geen geluid", "Er is geen", "requested user", APP.clientSecret, ...graph.validAccess]) assert.ok(!said.join().includes(secret), secret);
});

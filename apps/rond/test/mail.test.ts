/** Who gets which mail, in what language, and what happens when the mail server does not want it. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { serializeRoles, type Platform } from "@rond/platform";
import { startTestPlatform } from "../../../packages/platform/test/helpers.ts";
import { smtpMockConfig, startSmtpMock } from "../../../packages/platform/test/smtp-mock.ts";
import { Outbox } from "../server/mail/outbox.ts";
import en from "../server/mail/texts/en.json";
import nl from "../server/mail/texts/nl.json";
import { MIGRATIONS } from "../server/schema.ts";
import { ok, report, somebody, startRond, type Somebody, type TestPlatform } from "./helpers.ts";

type Mail = Parameters<Platform["mail"]["send"]>[0];

let t: TestPlatform;
let sent: Mail[] = [];
let [jan, fixer, helper, lead, admin] = [] as unknown as Somebody[];
test.beforeEach(async () => {
  t = await startRond();
  t.p.ctx.db.prepare("UPDATE users SET roles = '[]'").run(); // the first administrator would only be in the way
  jan = somebody(t, "jan", [], { language: "nl" });
  fixer = somebody(t, "fixer", ["fixer"]);
  helper = somebody(t, "helper", ["fixer"], { language: "nl" });
  lead = somebody(t, "lead", ["lead"]);
  admin = somebody(t, "boss", ["admin"]);
  t.p.mail.saveConfig({ enabled: true, host: "mail.example.com", fromAddress: "rond@example.com" });
  sent = [];
  t.p.mail.send = async (mail) => void sent.push(mail) as never;
});
test.afterEach(() => t.stop());

const waiting = (p = t.p) => (p.ctx.db.prepare("SELECT COUNT(*) AS n FROM mail_outbox").get() as { n: number }).n;
async function allSent() {
  while (waiting()) await new Promise((resolve) => setTimeout(resolve, 1));
}
/** Every mail that `action` leads to: who gets it and the first line. */
async function mailsAfter(action: () => Promise<unknown>) {
  await allSent();
  sent = [];
  await action();
  await allSent();
  return Object.fromEntries(sent.map((m) => [String(m.to).split("@")[0], m.text.split("\n")[0]]));
}
const act = (who: Somebody, id: number, action: string, body?: unknown) => ok(who("POST", `/api/tickets/${id}/${action}`, body));

test("new report: who gets this category, unless they turned it off", async () => {
  assert.deepEqual(await mailsAfter(() => report(jan)), { fixer: "New report: Studio and broadcast", helper: "Nieuwe melding: Studio en uitzending" });
  await ok(helper("PUT", "/api/team/me", { mailNew: false }));
  assert.deepEqual(await mailsAfter(() => report(jan)), { fixer: "New report: Studio and broadcast" });
  await ok(helper("PUT", "/api/team/me", { mailNew: true, categoryIds: [1] }));
  assert.deepEqual(await mailsAfter(() => report(jan)), { helper: "Nieuwe melding: Studio en uitzending" });
  assert.deepEqual(await mailsAfter(() => report(helper)), {}, "not about your own report");
});

test("from taken to done", async () => {
  const id = await report(jan);
  assert.deepEqual(await mailsAfter(() => act(fixer, id, "take")), { jan: "fixer is met je melding bezig" });
  assert.deepEqual(await mailsAfter(() => act(fixer, id, "release")), { helper: "Deze melding is weer vrij" });
  assert.deepEqual(await mailsAfter(() => act(helper, id, "take")), {}, "only the first time");
  assert.deepEqual(await mailsAfter(() => act(helper, id, "helpers", { userId: fixer.id })), { fixer: "helper asks for your help" });
  assert.deepEqual(await mailsAfter(() => act(fixer, id, "messages", { body: "Which one?", waiting: true })), { jan: "fixer heeft een vraag voor je" });
  assert.deepEqual(await mailsAfter(() => act(jan, id, "messages", { body: "The left one" })), { fixer: "jan replied", helper: "jan heeft gereageerd" });
  assert.deepEqual(await mailsAfter(() => act(lead, id, "messages", { body: "Thanks" })), { jan: "lead heeft gereageerd op je melding" });
  assert.deepEqual(await mailsAfter(() => act(helper, id, "messages", { body: "Psst", note: true })), { fixer: "helper wrote a note" });
  assert.deepEqual(await mailsAfter(() => act(helper, id, "helpers", { userId: lead.id, body: "And you?" })), { lead: "helper asks for your help", fixer: "helper wrote a note" });
  assert.deepEqual(await mailsAfter(() => ok(fixer("PATCH", `/api/tickets/${id}`, { status: "waiting", categoryId: 2 }))), {});
  assert.deepEqual(await mailsAfter(() => act(helper, id, "close", { body: "Solved" })), { jan: "Je melding is rond" });
  assert.deepEqual(await mailsAfter(() => act(jan, id, "messages", { body: "Thank you" })), { fixer: "jan replied", helper: "jan heeft gereageerd", lead: "jan replied" });
  assert.deepEqual(await mailsAfter(() => act(jan, id, "reopen", { body: "No, it is back" })), { fixer: "This report is open again", helper: "Deze melding is weer open", lead: "This report is open again" });
  assert.deepEqual(await mailsAfter(() => act(jan, id, "close")), {});
  assert.deepEqual(await mailsAfter(() => act(admin, id, "reopen", { body: "I still see it" })), {
    jan: "boss heeft gereageerd op je melding",
    fixer: "This report is open again",
    helper: "Deze melding is weer open",
    lead: "This report is open again",
  });
  assert.deepEqual(await mailsAfter(() => act(jan, id, "close", { body: "Never mind" })), { fixer: "jan replied", helper: "jan heeft gereageerd", lead: "jan replied" });
});

test("assigned by someone else; one mail for each person", async () => {
  const id = await report(jan);
  const assign = (who: number | null) => ok(lead("PUT", `/api/tickets/${id}/assignee`, { userId: who }));
  assert.deepEqual(await mailsAfter(() => assign(fixer.id)), { fixer: "lead gave you this report", jan: "fixer is met je melding bezig" });
  assert.deepEqual(await mailsAfter(() => assign(helper.id)), { helper: "lead heeft jou deze melding gegeven" });
  assert.deepEqual(await mailsAfter(() => assign(null)), { fixer: "This report is free again", helper: "Deze melding is weer vrij" });
  const own = await report(helper);
  assert.deepEqual(await mailsAfter(() => ok(lead("PUT", `/api/tickets/${own}/assignee`, { userId: helper.id }))), { helper: "lead heeft jou deze melding gegeven" });
});

test("nobody on it: a reply goes to who gets new reports", async () => {
  const id = await report(jan);
  assert.deepEqual(await mailsAfter(() => act(jan, id, "messages", { body: "Anyone?" })), { fixer: "jan replied", helper: "jan heeft gereageerd" });
  assert.deepEqual(await mailsAfter(() => act(lead, id, "messages", { body: "Who is this for?", note: true })), {});
  await act(jan, id, "close");
  assert.deepEqual(await mailsAfter(() => act(jan, id, "reopen", { body: "Oh no" })), { fixer: "This report is open again", helper: "Deze melding is weer open" });
});

test("work that is free because somebody lost the role", async () => {
  const id = await report(jan);
  await act(fixer, id, "take");
  assert.deepEqual(await mailsAfter(() => ok(admin("PUT", `/api/users/${fixer.id}`, { roles: [] }))), { helper: "Deze melding is weer vrij" });
});

test("what is in it", async () => {
  await mailsAfter(() => report(jan, { title: "No <b>sound</b>\r\nBcc: x@example.com", body: "Line 1\n\nLine 3 & <script>" }));
  const forFixer = sent.find((m) => m.to === "fixer@example.com")!;
  assert.deepEqual(forFixer, {
    to: "fixer@example.com",
    subject: "[#1] No <b>sound</b> Bcc: x@example.com",
    text: [
      "New report: Studio and broadcast",
      "jan reported something. Can you take it?",
      "> Line 1\n> \n> Line 3 & <script>",
      "--\nYou get this mail because new reports in this category come to you. You can turn that off in Rond. Please answer in Rond: nobody reads replies to this mail.\n",
    ].join("\n\n"),
    html: forFixer.html,
    headers: { "Auto-Submitted": "auto-generated" },
  });
  assert.match(forFixer.html!, /lang="en"/);
  assert.ok(!forFixer.html!.includes("<script>") && !forFixer.html!.includes("/tickets/1"), "no link without a public address");

  t.p.sso.saveConfig({ publicUrl: "https://rond.example.com" });
  await mailsAfter(() => act(fixer, 1, "close", { body: "Done, $& {{actor}}" }));
  assert.match(sent[0]!.text, /^Je melding is rond\n\nfixer heeft hem afgerond\..*\n\n> Done, \$& \{\{actor\}\}\n\nOpenen in Rond: https:\/\/rond\.example\.com\/tickets\/1\n/);
  assert.ok(sent[0]!.html!.includes('"https://rond.example.com/tickets/1"'));
});

test("no address or mail turned off: nothing waits", async () => {
  const [none, account] = [somebody(t, "none", ["fixer"], { email: null }), somebody(t, "sam@example.com", ["fixer"], { email: null })];
  for (const who of [none, account]) await ok(who("PUT", "/api/team/me", { categoryIds: [3] }));
  assert.deepEqual(await mailsAfter(() => report(jan, { categoryId: 3 })), { sam: "New report: Website and app" }, "the user name of a Microsoft account is an address");
  t.p.mail.saveConfig({ enabled: false });
  const id = await report(jan);
  await act(fixer, id, "take");
  assert.equal(waiting(), 0);
});

test("a slow or broken mail server is not in the way of anyone", async () => {
  let busy = 0;
  let most = 0;
  let go = () => {};
  const gate = new Promise<void>((resolve) => (go = resolve));
  t.p.mail.send = async () => {
    most = Math.max(most, ++busy);
    await gate;
    busy--;
    throw new Error("no thanks");
  };
  const id = await report(jan);
  await act(fixer, id, "take");
  assert.equal((await act(jan, id, "messages", { body: "Hi" })).messages.length, 2);
  assert.equal(waiting(), 4);
  go();
  const untried = () => (t.p.ctx.db.prepare("SELECT COUNT(*) AS n FROM mail_outbox WHERE attempts = 0").get() as { n: number }).n;
  while (untried()) await new Promise((resolve) => setTimeout(resolve, 1));
  assert.deepEqual([most, waiting()], [1, 4], "one at a time, and all are kept for later");
  assert.deepEqual(await ok(admin("DELETE", `/api/tickets/${id}`)), { ok: true });
  assert.equal(waiting(), 0);
});

test("tried again after 1, 5, 15 and 60 minutes and 6 hours, then dropped", async () => {
  // Without the app, so nothing else sends mail and the clock can be set.
  const bare = await startTestPlatform({ migrations: MIGRATIONS });
  try {
    const { db, log } = bare.p.ctx;
    const [reader, author] = [somebody(bare, "reader", ["fixer"]), somebody(bare, "author", ["fixer"])];
    const at = "2026-01-01T00:00:00.000Z";
    db.prepare("INSERT INTO tickets (title, body, category_id, assignee_id, status, created_at) VALUES ('Title', 'Body', 1, ?, 'busy', ?)").run(reader.id, at);
    const insert = db.prepare("INSERT INTO ticket_messages (ticket_id, kind, internal, author_id, body, created_at) VALUES (1, 'note', 1, ?, 'Hi', ?)");
    const note = Number(insert.run(author.id, at).lastInsertRowid);
    bare.p.mail.saveConfig({ enabled: true });

    let minutes = 0;
    const tries: number[] = [];
    const warnings: unknown[] = [];
    log.warn = ((about: unknown) => void warnings.push(about)) as typeof log.warn;
    bare.p.mail.send = async () => {
      tries.push(minutes);
      throw new Error("421 try later");
    };
    const outbox = new Outbox(bare.p, () => Date.parse(at) + minutes * 60_000);
    outbox.add(1, note, author.id, ["note", [reader.id, author.id, null, reader.id]]);
    for (; minutes <= 500; minutes++) await outbox.run();
    assert.deepEqual(tries, [0, 1, 6, 21, 81, 441]);
    assert.deepEqual([waiting(bare.p), warnings.length], [0, 1]);

    // The mail server is back a minute later, but this person may not read notes any more.
    const got: unknown[] = [];
    outbox.add(1, note, author.id, ["note", [reader.id]]);
    await outbox.run();
    assert.equal(waiting(bare.p), 1);
    db.prepare("UPDATE users SET roles = ? WHERE id = ?").run(serializeRoles([]), reader.id);
    bare.p.mail.send = async (mail) => void got.push(mail) as never;
    minutes += 1;
    await outbox.run();
    assert.deepEqual([got, waiting(bare.p)], [[], 0]);

    outbox.add(1, note, author.id, ["note", [reader.id]]);
    bare.p.mail.saveConfig({ enabled: false });
    await outbox.run();
    assert.deepEqual([got, waiting(bare.p)], [[], 0], "turned off: what was waiting is gone");
  } finally {
    await bare.stop();
  }
});

test("mail that was waiting when Rond stopped goes out after the start", async () => {
  t.p.mail.send = async () => Promise.reject(new Error("no"));
  await report(jan);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(waiting(), 2);
  await t.p.server.close();

  const smtp = await startSmtpMock();
  try {
    t.p.mail.saveConfig(smtpMockConfig(smtp));
    t.p.ctx.db.prepare("UPDATE mail_outbox SET next_at = '2026-01-01T00:00:00.000Z'").run();
    t = await startRond(t.root);
    for (let i = 0; i < 200 && waiting(); i++) await new Promise((resolve) => setTimeout(resolve, 10));
    assert.deepEqual(smtp.mails.map((m) => m.to), [["fixer@example.com"], ["helper@example.com"]]);
    const { raw } = smtp.mails[0]!;
    for (const part of [/^Auto-Submitted: auto-generated\r$/m, /^Subject: \[#1\] No sound\r$/m, /^From: Rond <rond@example\.com>\r$/m, /^Content-Type: multipart\/alternative/m, /^Content-Type: text\/plain/m, /^Content-Type: text\/html/m]) assert.match(raw, part);
  } finally {
    await smtp.close();
  }
});

test("texts: the same in both languages, with the same values, and nothing empty", () => {
  type Tree = { [key: string]: string | Tree };
  const flat = (tree: Tree, prefix = ""): [string, string][] => Object.entries(tree).flatMap(([k, v]) => (typeof v === "string" ? [[prefix + k, v] as [string, string]] : flat(v, `${prefix}${k}.`)));
  const [english, dutch] = [new Map(flat(en)), new Map(flat(nl))];
  assert.deepEqual([...english.keys()], [...dutch.keys()]);
  const values = (text: string) => (text.match(/\{\{\w+\}\}/g) ?? []).sort();
  for (const [key, text] of english) {
    assert.ok(text.trim() && dutch.get(key)!.trim(), key);
    assert.deepEqual(values(dutch.get(key)!), values(text), key);
    for (const v of values(text)) assert.ok(["{{actor}}", "{{person}}", "{{category}}"].includes(v), `${key}: ${v}`);
  }
});

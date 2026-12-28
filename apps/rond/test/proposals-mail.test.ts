/** The one mail about an idea or a plan: to whom, when, and what it does not say. */
import type { MailMessage } from "@rond/platform";
import assert from "node:assert/strict";
import { test } from "node:test";
import en from "../server/mail/texts/proposal/en.json";
import nl from "../server/mail/texts/proposal/nl.json";
import { ok, report, somebody, startRond, type Somebody, type TestPlatform } from "./helpers.ts";
import { MailWorld } from "./mailbox-world.ts";
import { edit as editProject } from "./projects-world.ts";
import { approve, at, decline, idea, plan, reopen, say, vote } from "./proposals-world.ts";

let t: TestPlatform;
let sent: MailMessage[] = [];
let send: (mail: MailMessage) => unknown;
let [jan, eva, fixer, lead, second, admin] = [] as unknown as Somebody[];
test.beforeEach(async () => {
  t = await startRond();
  t.p.ctx.db.prepare("UPDATE users SET roles = '[]'").run(); // the first administrator would only be in the way
  jan = somebody(t, "jan");
  eva = somebody(t, "eva", [], { language: "nl" });
  fixer = somebody(t, "fixer", ["fixer"]);
  lead = somebody(t, "sanne", ["lead"]);
  second = somebody(t, "noor", ["lead"]);
  admin = somebody(t, "boss", ["admin"]);
  t.p.mail.saveConfig({ enabled: true, host: "mail.example.com", fromAddress: "rond@example.com" });
  t.p.sso.saveConfig({ publicUrl: "https://rond.example.com" });
  sent = [];
  send = (mail) => sent.push(mail);
  t.p.mail.open = async () => ({ outdated: false, send: async (mail) => (await send(mail)) as never, close: () => undefined });
});
test.afterEach(() => t.stop());

const rows = () => t.p.ctx.db.prepare("SELECT user_id AS id, attempts, next_at AS next FROM mail_outbox WHERE proposal_id IS NOT NULL ORDER BY id").all() as { id: number; attempts: number; next: string }[];
const until = async (done: () => boolean) => {
  while (!done()) await new Promise((resolve) => setTimeout(resolve, 1));
};
const due = () => t.p.ctx.db.exec("UPDATE mail_outbox SET next_at = strftime('%FT%H:%M:%fZ', 'now', '-1 second')");
/** Five minutes later: gives the mails that go out. */
async function fiveMinutesLater() {
  sent = [];
  due();
  t.p.mail.repaired();
  await until(() => rows().length === 0);
  return sent;
}

test("approved: what it became, after five minutes, to who sent it in and nobody else", async () => {
  const { id } = await idea(jan);
  await vote(eva, id, "up");
  await say(eva, id, "Yes please");
  assert.equal(rows().length, 0);
  await approve(lead, id, { name: "Leave in the portal" });
  const [row, ...others] = rows();
  assert.deepEqual([row!.id, others.length], [jan.id, 0]);
  const minutes = (Date.parse(row!.next) - Date.now()) / 60_000;
  assert.ok(minutes > 4.5 && minutes <= 5, String(minutes));
  t.p.mail.repaired(); // that is for mail that failed
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual([sent.length, rows().length], [0, 1]);

  const [mail, ...more] = await fiveMinutesLater();
  assert.deepEqual([more.length, mail!.to, mail!.subject], [0, "jan@example.com", "Your idea ‘Ask for leave’ is approved"]);
  assert.match(mail!.text, /on the board now, as ‘Leave in the portal’/);
  assert.match(mail!.text, new RegExp(`https://rond\\.example\\.com/say\\?idea=${id}\n`));
  assert.match(mail!.text, /because you sent in this idea\. Please answer in Rond/);
  assert.doesNotMatch(mail!.text, /project team says|sanne|eva/);
  assert.equal(t.p.ctx.db.prepare("SELECT ticket_id AS id FROM mail_sent").get()!.id, 0);
});

test("declined: with the answer, in the language of the reader", async () => {
  const { id } = await idea(eva, "Vrij vragen");
  await decline(lead, id, "Dit jaar niet.\nVolgend jaar wel.");
  const [mail] = await fiveMinutesLater();
  assert.equal(mail!.subject, "Je idee ‘Vrij vragen’ gaan we niet doen");
  assert.match(mail!.text, /Dit zegt de projectleiding erover:\n\n> Dit jaar niet\.\n> Volgend jaar wel\./);
  await decline(lead, (await plan(fixer)).id);
  assert.equal((await fiveMinutesLater())[0]!.subject, "We are not going to do your plan ‘Search in clips’");
});

test("a hidden project: no name of it, and no sign that there is one", async () => {
  const [hidden, deleted] = [await idea(jan, "Same"), await plan(fixer, "Same")];
  const projects = [(await approve(lead, hidden.id, { name: "Laptops" })).project!, (await approve(lead, deleted.id, { name: "Laptops" })).project!];
  await editProject(lead, projects[0]!.id, { hidden: true });
  await ok(admin("DELETE", `/api/projects/${projects[1]!.id}`));
  const mails = await fiveMinutesLater();
  assert.equal(mails.length, 2);
  assert.doesNotMatch(JSON.stringify(mails), /Laptops/);
  for (const m of mails) assert.doesNotMatch(m.text, /board|hidden|project/);
  assert.equal(mails[0]!.text.split("\n")[2], mails[1]!.text.split("\n")[2]);
});

test("no mail when they decided themselves, or when there is nothing to tell any more", async () => {
  const gone = async (action: () => Promise<unknown>) => {
    await action();
    assert.deepEqual(await fiveMinutesLater(), []);
  };
  await gone(async () => approve(lead, (await idea(lead)).id));
  await gone(async () => {
    const { id } = await idea(jan, "Open again");
    await decline(lead, id);
    await reopen(second, id);
  });
  await gone(async () => {
    const { id } = await idea(jan, "Deleted");
    await decline(lead, id);
    await ok(admin("DELETE", at(id)));
    assert.equal(rows().length, 0);
  });
  await gone(async () => {
    const { id } = await idea(lead, "In the end by themselves");
    await decline(second, id);
    await reopen(lead, id);
    await approve(lead, id);
  });
  await gone(async () => {
    const { id } = await idea(eva, "Account deleted");
    await decline(lead, id);
    await ok(admin("DELETE", `/api/users/${eva.id}`));
  });
  await gone(async () => {
    t.p.ctx.db.prepare("UPDATE users SET email = NULL WHERE id = ?").run(jan.id);
    await decline(lead, (await idea(jan, "No address")).id);
    t.p.mail.saveConfig({ enabled: false });
    await decline(lead, (await idea(fixer, "Mail is off")).id);
    assert.equal(rows().length, 0);
    t.p.mail.saveConfig({ enabled: true });
  });
});

test("declined, open again and approved within five minutes is one mail, with how it is then", async () => {
  const { id } = await idea(jan);
  await decline(lead, id);
  await reopen(lead, id);
  await approve(second, id);
  assert.deepEqual((await fiveMinutesLater()).map((m) => m.subject), ["Your idea ‘Ask for leave’ is approved"]);
});

test("decided again while the mail is on its way: one more when it went out, one in all when it did not", async () => {
  for (const fails of [false, true]) {
    const { id } = await idea(jan, `Fails ${fails}`);
    await decline(lead, id);
    let went = () => {};
    let busy = false;
    send = (mail) => {
      busy = true;
      return new Promise<void>((resolve, reject) => (went = () => (fails ? reject(new Error("the line was cut")) : (sent.push(mail), resolve()))));
    };
    due();
    sent = [];
    await report(jan, { title: "Wake", body: `${fails}` }); // a mail of a ticket wakes the queue
    t.p.ctx.db.prepare("DELETE FROM mail_outbox WHERE ticket_id IS NOT NULL").run();
    await until(() => busy);
    await reopen(lead, id);
    await approve(lead, id);
    assert.equal(rows().length, 2);
    send = (mail) => sent.push(mail);
    went();
    await until(() => (fails ? rows()[0]!.attempts === 1 : rows().length === 1));
    await new Promise((resolve) => setTimeout(resolve, 5));
    const first = sent.map((m) => m.subject);
    const next = (await fiveMinutesLater()).map((m) => m.subject);
    assert.deepEqual([first, next], [fails ? [] : [`We are not going to do your idea ‘Fails ${fails}’`], [`Your idea ‘Fails ${fails}’ is approved`]]);
  }
});

test("an answer to the mail waits for an administrator", async () => {
  const w = await MailWorld.start();
  try {
    const { id } = await idea(w.person("ton"), "Studio [#1]"); // a title that looks like the number of a report
    await report(w.person("jan"));
    await w.until(() => w.count("mail_outbox WHERE ticket_id IS NOT NULL") === 0);
    await w.on();
    await decline(w.admin, id);
    w.db.exec("UPDATE mail_outbox SET next_at = strftime('%FT%H:%M:%fZ', 'now', '-1 second')");
    w.t.p.mail.repaired();
    await w.sent();
    w.box.answer(w.graph.mails.at(-1)!.raw, { words: "What a pity" });
    await w.look();
    assert.deepEqual([w.became(), w.count("tickets"), w.count("ticket_messages"), w.count("proposal_comments"), (await w.piles()).check.length], [["waiting whichReport"], 1, 0, 0, 1]);
  } finally {
    await w.stop();
  }
});

test("texts: the same in both languages, with the same values", () => {
  type Tree = { [key: string]: string | Tree };
  const values = (tree: Tree): Tree => Object.fromEntries(Object.entries(tree).map(([key, text]) => [key, typeof text === "string" ? (assert.ok(text.trim()), (text.match(/\{\{\w+\}\}/g) ?? []).sort().join()) : values(text)]));
  assert.deepEqual(values(nl), values(en));
});

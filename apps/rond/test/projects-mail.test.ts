/** The one mail about projects: to whom, when, and what it does not say. */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { MailMessage } from "@rond/platform";
import en from "../server/mail/texts/project/en.json";
import nl from "../server/mail/texts/project/nl.json";
import { MailWorld } from "./mailbox-world.ts";
import { ok, report, somebody, startRond, type Somebody, type TestPlatform } from "./helpers.ts";
import { add, at, edit, editSubtask, finish, subtask } from "./projects-world.ts";

let t: TestPlatform;
let sent: MailMessage[] = [];
let send: (mail: MailMessage) => unknown;
let [jan, fixer, milan, lead, second, admin] = [] as unknown as Somebody[];
test.beforeEach(async () => {
  t = await startRond();
  t.p.ctx.db.prepare("UPDATE users SET roles = '[]'").run(); // the first administrator would only be in the way
  jan = somebody(t, "jan");
  fixer = somebody(t, "fixer", ["fixer"]);
  milan = somebody(t, "milan", ["fixer"], { language: "nl" });
  lead = somebody(t, "sanne", ["lead"]);
  second = somebody(t, "noor", ["lead"]);
  admin = somebody(t, "boss", ["admin"]);
  t.p.mail.saveConfig({ enabled: true, host: "mail.example.com", fromAddress: "rond@example.com" });
  sent = [];
  send = (mail) => sent.push(mail);
  t.p.mail.open = async () => ({ outdated: false, send: async (mail) => (await send(mail)) as never, close: () => undefined });
});
test.afterEach(() => t.stop());

const rows = () => t.p.ctx.db.prepare("SELECT user_id AS id, attempts, next_at AS next FROM mail_outbox WHERE project_id IS NOT NULL ORDER BY id").all() as { id: number; attempts: number; next: string }[];
const until = async (done: () => boolean) => {
  while (!done()) await new Promise((resolve) => setTimeout(resolve, 1));
};
/** Five minutes later: gives the mails that go out. */
async function fiveMinutesLater() {
  sent = [];
  t.p.ctx.db.exec("UPDATE mail_outbox SET next_at = strftime('%FT%H:%M:%fZ', 'now', '-1 second')");
  t.p.mail.repaired();
  await until(() => rows().length === 0);
  return sent;
}
const give = async (who: Somebody, id: number, name: string, to: Somebody, more: object = {}) => {
  const s = await subtask(who, id, name);
  await editSubtask(who, id, s.id, { personId: to.id, ...more });
  return s;
};

test("ten subtasks are one mail, five minutes after the first", async () => {
  const { id } = await add(lead);
  await edit(lead, id, { join: [fixer.id] });
  for (let n = 1; n <= 10; n++) await give(lead, id, `Part ${n}`, fixer, n === 1 ? { start: "2027-02-01", end: "2027-02-26" } : {});
  const [row, ...others] = rows();
  assert.deepEqual([row!.id, others.length], [fixer.id, 0]);
  const minutes = (Date.parse(row!.next) - Date.now()) / 60_000;
  assert.ok(minutes > 4.5 && minutes <= 5, String(minutes));
  t.p.mail.repaired(); // that is for mail that failed
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual([sent.length, rows().length], [0, 1]);

  const [mail, ...more] = await fiveMinutesLater();
  assert.equal(more.length, 0);
  assert.deepEqual([mail!.to, mail!.subject], ["fixer@example.com", "sanne has 10 subtasks for you in ‘Studio 1’"]);
  assert.match(mail!.text, /Part 1, due 26\u00a0Feb( 2027)?\nPart 2\n/);
  assert.match(mail!.text, /Please answer in Rond/);
  assert.match(mail!.html!, /Part 10/);

  // The next one only tells what is new.
  await give(second, id, "Part 11", fixer);
  const [next] = await fiveMinutesLater();
  assert.equal(next!.subject, "noor has a subtask for you in ‘Studio 1’");
  assert.doesNotMatch(next!.text, /Part 10/);
});

test("only put on it, in the language of the reader, with a link", async () => {
  t.p.sso.saveConfig({ publicUrl: "https://rond.example.com" });
  const { id } = await add(lead);
  await edit(lead, id, { join: [milan.id, lead.id] });
  await edit(second, id, { join: [milan.id] });
  const mails = await fiveMinutesLater();
  assert.deepEqual(mails.map((m) => [m.to, m.subject]), [["milan@example.com", "sanne vraagt je mee te doen aan ‘Studio 1’"]]);
  assert.match(mails[0]!.text, new RegExp(`https://rond\\.example\\.com/projects\\?open=${id}\n`));
});

test("no mail when there is nothing left to tell, or when they did it themselves", async () => {
  const { id } = await add(lead);
  const gone = async (action: () => Promise<unknown>) => {
    await action();
    assert.deepEqual(await fiveMinutesLater(), []);
  };
  await gone(async () => {
    await edit(lead, id, { join: [lead.id] });
    const s = await subtask(lead, id, "Mine");
    await ok(lead("POST", at(id, `/subtasks/${s.id}/take`)));
  });
  await gone(async () => {
    const s = await give(lead, id, "Taken back", fixer);
    await editSubtask(lead, id, s.id, { personId: null });
  });
  await gone(async () => {
    const s = await give(lead, id, "Removed", fixer);
    await ok(lead("DELETE", at(id, `/subtasks/${s.id}`)));
  });
  await gone(async () => {
    const s = await give(lead, id, "Done already", fixer);
    await ok(fixer("PUT", at(id, `/subtasks/${s.id}/done`), { done: true }));
  });
  await gone(async () => {
    await edit(lead, id, { join: [fixer.id] });
    await give(lead, id, "Not me", fixer);
    await ok(fixer("POST", at(id, "/leave")));
  });
  await gone(async () => {
    await edit(lead, id, { join: [fixer.id] });
    await edit(second, id, { leave: [fixer.id] });
  });
  await gone(async () => {
    await edit(lead, id, { join: [fixer.id] });
    await ok(admin("PUT", `/api/users/${fixer.id}`, { roles: [] }));
    await ok(admin("PUT", `/api/users/${fixer.id}`, { roles: ["fixer"] }));
  });
  await gone(async () => {
    const ticket = await report(jan);
    await subtask(lead, id, "With a ticket", { ticketId: ticket });
    t.p.ctx.db.prepare("DELETE FROM mail_outbox WHERE ticket_id IS NOT NULL").run(); // those are about the report
  });
  await gone(async () => {
    await edit(lead, id, { join: [fixer.id] });
    await finish(lead, id);
  });
  await gone(async () => {
    const other = await add(lead, "Other");
    await edit(lead, other.id, { join: [fixer.id] });
    await ok(admin("DELETE", at(other.id)));
    assert.equal(rows().filter((r) => r.id === fixer.id).length, 0);
  });
});

test("hidden when it goes: no name of the project or the subtask, anywhere in it", async () => {
  const { id } = await add(lead, "Laptops");
  await give(lead, id, "Order list", fixer);
  await give(lead, id, "Bestellijst", milan);
  await edit(lead, id, { hidden: true });
  const mails = await fiveMinutesLater();
  assert.deepEqual(mails.map((m) => m.subject), ["sanne has something ready for you", "sanne heeft iets voor je klaargezet"]);
  assert.doesNotMatch(JSON.stringify(mails), /Laptops|Order list|Bestellijst/);
  await edit(lead, id, { hidden: false });
  await give(lead, id, "Unpack", fixer);
  assert.match((await fiveMinutesLater())[0]!.subject, /‘Laptops’/);
});

test("what is added while a mail is on its way is told in the next one, once, also when the first one fails", async () => {
  const { id } = await add(lead);
  for (const fails of [false, true]) {
    await give(lead, id, `One ${fails}`, fixer);
    let went = () => {};
    let busy = false;
    send = (mail) => {
      busy = true;
      return new Promise<void>((resolve, reject) => (went = () => (fails ? reject(new Error("the line was cut")) : (sent.push(mail), resolve()))));
    };
    t.p.ctx.db.exec("UPDATE mail_outbox SET next_at = strftime('%FT%H:%M:%fZ', 'now', '-1 second')");
    sent = [];
    // Another mail of a ticket wakes the queue.
    await report(jan, { title: "Wake", body: `${fails}` });
    t.p.ctx.db.prepare("DELETE FROM mail_outbox WHERE ticket_id IS NOT NULL").run();
    await until(() => busy);
    await give(lead, id, `Two ${fails}`, fixer);
    assert.equal(rows().length, 2);
    send = (mail) => sent.push(mail);
    went();
    await until(() => (fails ? rows()[0]!.attempts === 1 : rows().length === 1));
    await new Promise((resolve) => setTimeout(resolve, 5));
    const first = [...sent];
    const [mail, ...more] = await fiveMinutesLater();
    assert.equal(more.length, 0);
    assert.deepEqual([first.length, /One/.test(mail!.text), /Two/.test(mail!.text)], fails ? [0, true, true] : [1, false, true]);
  }
});

test("with mail off, or no address, nothing waits", async () => {
  const { id } = await add(lead);
  t.p.ctx.db.prepare("UPDATE users SET email = NULL WHERE id = ?").run(fixer.id);
  await edit(lead, id, { join: [fixer.id] });
  t.p.mail.saveConfig({ enabled: false });
  await edit(lead, id, { join: [milan.id] });
  assert.equal(rows().length, 0);
});

test("an answer to the mail waits for an administrator: no comment, no ticket", async () => {
  const w = await MailWorld.start();
  try {
    const { id } = await add(w.admin, "Studio [#1]"); // a name that looks like the number of a report
    await edit(w.admin, id, { join: [w.person("ton", ["fixer"]).id] });
    await report(w.person("jan"));
    await w.until(() => w.count("mail_outbox WHERE ticket_id IS NOT NULL") === 0);
    await w.on();
    w.db.exec("UPDATE mail_outbox SET next_at = strftime('%FT%H:%M:%fZ', 'now', '-1 second')");
    w.t.p.mail.repaired();
    await w.sent();
    const mail = w.graph.mails.at(-1)!.raw;
    assert.equal(w.count("mail_sent WHERE ticket_id = 0"), 1);
    w.box.answer(mail, { words: "I will do it on Friday" });
    await w.look();
    assert.deepEqual([w.became(), w.count("tickets"), w.count("ticket_messages"), w.count("project_comments"), (await w.piles()).check.length], [["waiting whichReport"], 1, 0, 0, 1]);
  } finally {
    await w.stop();
  }
});

test("texts: the same in both languages, with the same values", () => {
  assert.deepEqual(Object.keys(en), Object.keys(nl));
  const values = (text: string) => (text.match(/\{\{\w+\}\}/g) ?? []).sort();
  for (const key of Object.keys(en) as (keyof typeof en)[]) assert.deepEqual(values(nl[key]), values(en[key]), key);
  assert.deepEqual([values(en.hidden), values(en.hiddenText)], [["{{actor}}"], []], "no name of what is hidden");
});

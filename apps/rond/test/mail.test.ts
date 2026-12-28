/** Who gets which mail, in what language, and what happens when the mail server does not want it. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { HttpError, migrate, serializeRoles, type MailMessage, type Platform } from "@rond/platform";
import { startGraphMock } from "../../../packages/platform/test/graph-mock.ts";
import { startTestPlatform } from "../../../packages/platform/test/helpers.ts";
import { smtpMockConfig, startSmtpMock } from "../../../packages/platform/test/smtp-mock.ts";
import { Outbox } from "../server/mail/outbox.ts";
import { renderMail } from "../server/mail/render.ts";
import en from "../server/mail/texts/en.json";
import nl from "../server/mail/texts/nl.json";
import type { Person } from "../server/people.ts";
import { HANDBOOK_MIGRATIONS } from "../server/handbook/schema.ts";
import { PROJECT_MIGRATIONS } from "../server/projects/schema.ts";
import { MIGRATIONS } from "../server/schema.ts";
import { SOFTWARE_MIGRATIONS } from "../server/software/schema.ts";
import { ok, report, somebody, startRond, upload, type Somebody, type TestPlatform } from "./helpers.ts";

/** Puts something in the place of the mail server. */
const mailServer = (p: Platform, send: (mail: MailMessage, timeoutMs?: number) => unknown) => {
  p.mail.open = async (timeoutMs) => ({ outdated: false, send: async (mail) => (await send(mail, timeoutMs)) as never, close: () => undefined });
};
/** What the mail server says about one mail, like nodemailer passes it on. */
const refusal = (response: string, command = "DATA") =>
  Object.assign(new Error(response), { code: command === "DATA" ? "EMESSAGE" : "EENVELOPE", command, response, responseCode: Number(response.slice(0, 3)), permanent: response.startsWith("5") });

let t: TestPlatform;
let sent: MailMessage[] = [];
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
  mailServer(t.p, (mail) => sent.push(mail));
});
test.afterEach(() => t.stop());

/** Nobody reads the answers. */
const NOT_READ = { address: "", reads: false };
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
/** The text of the last mail to this person, without the line about answers that is in every mail. */
const textFor = (who: Somebody) => sent.findLast((m) => m.to === `${who.person.name}@example.com`)!.text.replace(/ (Please answer in Rond|Reageer in Rond): .*\n$/, "");

test("new report: who gets this category, unless they turned it off", async () => {
  assert.deepEqual(await mailsAfter(() => report(jan)), { fixer: "New report: Studio and broadcast", helper: "Nieuwe melding: Studio en uitzending" });
  await ok(helper("PUT", "/api/team/me", { mailNew: false }));
  assert.deepEqual(await mailsAfter(() => report(jan, { title: "No light" })), { fixer: "New report: Studio and broadcast" });
  await ok(helper("PUT", "/api/team/me", { mailNew: true, categoryIds: [1] }));
  assert.deepEqual(await mailsAfter(() => report(jan, { title: "No picture" })), { helper: "Nieuwe melding: Studio en uitzending" });
});

test("the only one in a category reports something in it: somebody else hears about it, and the page says who", async () => {
  type GoesTo = { goesTo: Person[] };
  const beforehand = async (who: Somebody) => (await ok<{ categories: GoesTo[] }>(who("GET", "/api/categories"))).categories[0]!.goesTo;
  let own!: GoesTo & { id: number };
  const send = async (title: string) => (own = await ok(helper("POST", "/api/tickets", { categoryId: 1, title, body: "Not my kind of thing" }), 201));

  await ok(helper("PUT", "/api/team/me", { categoryIds: [1] }));
  assert.deepEqual([await beforehand(jan), await beforehand(helper)], [[helper.person], [fixer.person]]);
  assert.deepEqual(await mailsAfter(() => send("No sound")), { fixer: "New report: Studio and broadcast" });
  assert.deepEqual(own.goesTo, [fixer.person]);
  assert.match(textFor(fixer), /\nYou get this mail because you can take this report\./, "other reports in this category do not come to them");
  assert.deepEqual(await mailsAfter(() => act(helper, own.id, "messages", { body: "Anyone?" })), { fixer: "helper replied" });
  await act(helper, own.id, "close");
  assert.deepEqual(await mailsAfter(() => act(helper, own.id, "reopen", { body: "It is back" })), { fixer: "This report is open again" });

  t.p.ctx.db.prepare("UPDATE users SET roles = '[]' WHERE id != ?").run(helper.id);
  assert.deepEqual(await mailsAfter(() => send("No picture either")), {});
  assert.deepEqual([await beforehand(helper), own.goesTo], [[helper.person], [helper.person]], "nobody else is there");
});

test("what comes in again, because the answer got lost on the way back, gives no second mail", async () => {
  const id = await report(jan);
  assert.deepEqual(await mailsAfter(() => report(jan)), {});
  const question = { body: "Which one?", waiting: true };
  await act(fixer, id, "messages", question);
  assert.deepEqual(await mailsAfter(() => act(fixer, id, "messages", question)), {});
  await act(fixer, id, "close", { body: "Solved" });
  assert.deepEqual(await mailsAfter(() => act(fixer, id, "close", { body: "Solved" })), {});
  assert.deepEqual(await mailsAfter(() => act(fixer, id, "messages", { body: "Solved" })), {}, "the words of the closing were still in the box");
});

test("words that went out as a reply come along when it is closed, and give no second mail of their own when it is opened again", async () => {
  const id = await report(jan);
  await act(fixer, id, "messages", { body: "New cable" });
  await mailsAfter(() => act(fixer, id, "close", { body: "New cable" }));
  assert.match(textFor(jan), /^Je melding is rond\n[^>]+\n> New cable\n/);
  await act(fixer, id, "messages", { body: "Not yet after all" });
  assert.deepEqual(await mailsAfter(() => act(fixer, id, "reopen", { body: "Not yet after all" })), { helper: "Deze melding is weer open" });
});

test("closing with a text and a picture is one mail, with the text; so is opening it again", async () => {
  const id = await report(jan);
  await act(helper, id, "take");
  await mailsAfter(async () => act(helper, id, "close", { body: "New cable", attachmentIds: [await upload(helper)] }));
  assert.equal(sent.length, 1);
  assert.equal(textFor(jan), "Je melding is rond\n\nhelper heeft hem afgerond. Toch niet opgelost? Kies dat in Rond, dan gaat hij weer open.\n\n> New cable\n\nEr hoort een afbeelding bij. Die zie je in Rond.\n\n--\nJe krijgt deze mail omdat je dit hebt gemeld.");
  await mailsAfter(async () => act(jan, id, "reopen", { body: "It is back", attachmentIds: [await upload(jan), await upload(jan)] }));
  assert.equal(sent.length, 1);
  assert.equal(textFor(helper), "Deze melding is weer open\n\nHet is nog niet opgelost, zegt jan:\n\n> It is back\n\nEr horen 2 afbeeldingen bij. Die zie je in Rond.\n\n--\nJe krijgt deze mail omdat je aan deze melding werkt.");
  assert.match(sent[0]!.html!, /Er horen 2 afbeeldingen bij\./);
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
  assert.deepEqual(await mailsAfter(() => act(helper, id, "messages", { body: "Psst", note: true })), { fixer: "helper wrote a note", lead: "helper wrote a note" });
  assert.match(textFor(fixer), /^helper wrote a note\n\nOnly fixers can read it\.\n\n> Psst\n/, "no promise about the reporter, who can be a fixer as well");
  assert.deepEqual(await mailsAfter(() => act(helper, id, "helpers", { userId: lead.id, body: "And you?" })), { lead: "helper asks for your help", fixer: "helper wrote a note" });
  assert.deepEqual(await mailsAfter(() => ok(fixer("PATCH", `/api/tickets/${id}`, { status: "waiting", categoryId: 2 }))), {});
  assert.deepEqual(await mailsAfter(() => act(helper, id, "close", { body: "Solved" })), { jan: "Je melding is rond", fixer: "helper closed this report", lead: "helper closed this report" });
  assert.deepEqual(await mailsAfter(() => act(jan, id, "messages", { body: "Thank you" })), { fixer: "jan replied", helper: "jan heeft gereageerd", lead: "jan replied" });
  assert.deepEqual(await mailsAfter(() => act(jan, id, "reopen", { body: "No, it is back" })), { fixer: "This report is open again", helper: "Deze melding is weer open", lead: "This report is open again" });
  assert.deepEqual(await mailsAfter(() => act(jan, id, "close")), { fixer: "jan closed this report", helper: "jan heeft deze melding afgerond", lead: "jan closed this report" });
  assert.deepEqual(await mailsAfter(() => act(admin, id, "reopen", { body: "I still see it" })), {
    jan: "boss heeft gereageerd op je melding",
    fixer: "This report is open again",
    helper: "Deze melding is weer open",
    lead: "This report is open again",
  });
  assert.deepEqual(await mailsAfter(() => act(jan, id, "close", { body: "Never mind" })), { fixer: "jan closed this report", helper: "jan heeft deze melding afgerond", lead: "jan closed this report" });
});

test("assigned by someone else; one mail for each person", async () => {
  const id = await report(jan);
  const assign = (who: number | null) => ok(lead("PUT", `/api/tickets/${id}/assignee`, { userId: who }));
  assert.deepEqual(await mailsAfter(() => assign(fixer.id)), { fixer: "lead gave you this report", jan: "fixer is met je melding bezig" });
  assert.deepEqual(await mailsAfter(() => assign(helper.id)), { helper: "lead heeft jou deze melding gegeven", fixer: "This report is no longer with you" });
  assert.deepEqual(await mailsAfter(() => assign(null)), { fixer: "This report is free again", helper: "Deze melding ligt niet meer bij jou" });
  const own = await report(helper);
  assert.deepEqual(await mailsAfter(() => ok(lead("PUT", `/api/tickets/${own}/assignee`, { userId: helper.id }))), { helper: "lead heeft jou deze melding gegeven" });
});

test("no longer with you: when somebody else gives it away, takes it over or makes it free", async () => {
  const id = await report(jan);
  const assign = (to: number | null) => mailsAfter(() => ok(lead("PUT", `/api/tickets/${id}/assignee`, { userId: to })));
  await act(helper, id, "take");
  await assign(fixer.id);
  assert.equal(textFor(helper), "Deze melding ligt niet meer bij jou\n\nlead heeft hem aan fixer gegeven.\n\n--\nJe krijgt deze mail omdat deze melding bij jou lag.");
  assert.deepEqual(await assign(lead.id), { fixer: "This report is no longer with you" });
  assert.equal(textFor(fixer), "This report is no longer with you\n\nlead took it over.\n\n--\nYou get this mail because this report was with you.");
  assert.deepEqual(await assign(helper.id), { helper: "lead heeft jou deze melding gegeven" }, "not about what you gave away yourself");
  await assign(null);
  assert.equal(textFor(helper), "Deze melding ligt niet meer bij jou\n\nlead heeft hem weer vrijgegeven, zodat iemand anders hem kan oppakken.\n\n--\nJe krijgt deze mail omdat deze melding bij jou lag.");

  // Without a role somebody knows that it is no longer theirs, also when they reported it themselves.
  const own = await report(helper);
  await act(helper, own, "take");
  assert.deepEqual(await mailsAfter(() => ok(admin("PUT", `/api/users/${helper.id}`, { roles: [] }))), { fixer: "This report is free again" });
});

test("closed by a colleague: whoever works on it has nothing left to do", async () => {
  const id = await report(jan);
  await act(helper, id, "take");
  await act(helper, id, "helpers", { userId: fixer.id });
  assert.deepEqual(await mailsAfter(() => act(lead, id, "close", { body: "New cable" })), { jan: "Je melding is rond", helper: "lead heeft deze melding afgerond", fixer: "lead closed this report" });
  assert.equal(textFor(helper), "lead heeft deze melding afgerond\n\nJe hoeft er niets meer aan te doen.\n\n> New cable\n\n--\nJe krijgt deze mail omdat je aan deze melding werkte.");

  const own = await report(helper);
  await act(helper, own, "take");
  await act(helper, own, "helpers", { userId: fixer.id });
  assert.deepEqual(await mailsAfter(() => act(lead, own, "close")), { helper: "Je melding is rond", fixer: "lead closed this report" }, "one mail for who reported it as well");
  assert.equal(textFor(fixer), "lead closed this report\n\nThere is nothing left for you to do.\n\n--\nYou get this mail because you were working on this report.");
});

test("given back: others hear about it, also when nobody else is in that category", async () => {
  const release = (id: number) => mailsAfter(async () => (await act(fixer, id, "take"), await act(fixer, id, "release")));
  await ok(fixer("PUT", "/api/team/me", { categoryIds: [3] }));
  const id = await report(jan, { categoryId: 3 });
  assert.deepEqual(await release(id), { jan: "fixer is met je melding bezig", helper: "Deze melding is weer vrij" });
  assert.match(textFor(helper), /\nJe krijgt deze mail omdat je deze melding kunt oppakken\. Mail over nieuwe meldingen kun je uitzetten in Rond, bij Team\.$/);

  await act(helper, id, "take");
  assert.deepEqual(await mailsAfter(() => act(helper, id, "release")), { fixer: "This report is free again" }, "the others in the category first");
  await ok(helper("PUT", "/api/team/me", { mailNew: false }));
  assert.deepEqual(await release(id), {}, "who does not want this mail is not passed over for somebody else");
  t.p.ctx.db.prepare("UPDATE users SET roles = '[]' WHERE id = ?").run(helper.id);
  assert.deepEqual(await release(id), { boss: "This report is free again" }, "no other fixers: the administrators");
  assert.match(textFor(admin), /\nYou get this mail because you can take this report\. You can turn off mail about new reports in Rond, under Team\.$/);
});

test("an answer when whoever had it has no role any more", async () => {
  const id = await report(jan);
  await act(fixer, id, "take");
  await act(fixer, id, "close");
  await ok(admin("PUT", `/api/users/${fixer.id}`, { roles: [] }));
  assert.deepEqual(await mailsAfter(() => act(jan, id, "messages", { body: "It is broken again" })), { helper: "jan heeft gereageerd" });
});

test("an answer about a report that nobody has does not say that it is with you", async () => {
  const id = await report(jan);
  const free = "Nobody has it now. Can you take it?";
  const answer = "There is a new message from the person who reported this:";
  const canTake = "--\nYou get this mail because you can take this report. You can turn off mail about new reports in Rond, under Team.";
  const mailsAbout = (body: string, action = "messages") => mailsAfter(() => act(jan, id, action, { body }));

  await mailsAbout("Anyone?");
  assert.deepEqual(textFor(fixer).split("\n\n"), ["jan replied", free, answer, "> Anyone?", canTake]);
  assert.match(textFor(helper), /^jan heeft gereageerd\n\nHij ligt nu bij niemand\. Pak jij hem op\?\n\nEr is een nieuw bericht .*\n\n--\nJe krijgt deze mail omdat je deze melding kunt oppakken\./s);
  await act(lead, id, "close");
  await mailsAbout("Thank you!");
  assert.deepEqual(textFor(fixer).split("\n\n"), ["jan replied", answer, "> Thank you!", canTake], "it is done, so there is nothing to take");
  await mailsAbout("No, it is back", "reopen");
  assert.deepEqual(textFor(fixer).split("\n\n"), ["This report is open again", free, "It is not solved yet, says jan:", "> No, it is back", canTake]);

  await act(fixer, id, "take");
  await act(fixer, id, "helpers", { userId: helper.id });
  await mailsAbout("Thanks");
  assert.deepEqual(textFor(fixer).split("\n\n"), ["jan replied", answer, "> Thanks", "--\nYou get this mail because you are working on this report."]);
  assert.match(textFor(helper), /omdat je aan deze melding werkt\.$/, "so does who was asked for help");
});

test("whoever asked something hears the answer, also without working on it", async () => {
  const id = await report(jan);
  await act(fixer, id, "take");
  const mails = (who: Somebody, body: string, more = {}, about = id) => mailsAfter(() => act(who, about, "messages", { body, ...more }));
  const wrote = "--\nYou get this mail because you wrote something here yourself.";

  await mails(lead, "Which one?", { waiting: true });
  assert.deepEqual(await mails(jan, "The left one"), { fixer: "jan replied", lead: "jan replied" });
  assert.equal(textFor(lead), `jan replied\n\nThere is a new message from the person who reported this:\n\n> The left one\n\n${wrote}`);
  assert.match(textFor(fixer), /\nYou get this mail because you are working on this report\.$/);
  assert.deepEqual(await mails(admin, "Is it on the list?", { note: true }), { fixer: "boss wrote a note", lead: "boss wrote a note" });
  assert.deepEqual(await mails(jan, "Anyone?"), { fixer: "jan replied", lead: "jan replied" }, "a note is not what the reporter answers");
  assert.deepEqual(await mails(fixer, "Not before Monday", { note: true }), { boss: "fixer wrote a note", lead: "fixer wrote a note" }, "both asked something");
  assert.equal(textFor(admin), `fixer wrote a note\n\nOnly fixers can read it.\n\n> Not before Monday\n\n${wrote}`);
  await mails(fixer, "It is on its way");
  assert.deepEqual(await mails(jan, "Great"), { fixer: "jan replied" }, "that is an answer to the fixer");
  t.p.ctx.db.prepare("UPDATE users SET roles = '[]' WHERE id = ?").run(admin.id);
  assert.deepEqual(await mails(fixer, "It is here", { note: true }), { lead: "fixer wrote a note" }, "whoever has no role any more does not count");

  await mails(lead, "And the right one?", { waiting: true });
  await mails(fixer, "I will be there this afternoon");
  const both = { fixer: "jan replied", lead: "jan replied" };
  assert.deepEqual([await mails(jan, "Hi!"), await mails(jan, "That one works")], [both, both], "also when a colleague wrote something in between, and in more than one message");
  await mails(fixer, "Good");
  assert.deepEqual(await mails(jan, "Thanks"), { fixer: "jan replied" }, "the lead has had the answer");

  await mails(lead, "Is there a spare one?", { note: true });
  await mails(fixer, "It will be done today");
  await mails(helper, "The studio is free until 5", { note: true });
  assert.deepEqual(await mails(fixer, "Yes, in the cupboard", { note: true }), { lead: "fixer wrote a note", helper: "fixer heeft een notitie geschreven" }, "what only jan heard was no answer to them");

  const free = await report(jan, { title: "Nobody has this one" });
  await mails(lead, "Since when?", { waiting: true }, free);
  assert.deepEqual(await mails(jan, "Friday", {}, free), { fixer: "jan replied", helper: "jan heeft gereageerd", lead: "jan replied" });
  assert.match(textFor(lead), new RegExp(`^jan replied\\n\\nNobody has it now\\. Can you take it\\?\\n\\n.*\\n\\n${wrote}$`, "s"));
});

test("the same about a report of a colleague", async () => {
  const id = await report(helper);
  await act(helper, id, "take");
  await act(fixer, id, "messages", { body: "Which plug?" });
  assert.deepEqual(await mailsAfter(() => act(helper, id, "messages", { body: "USB-C" })), { fixer: "helper replied" });
  await act(helper, id, "release");
  await act(fixer, id, "take");
  await act(helper, id, "messages", { body: "Any news?" });
  assert.deepEqual(await mailsAfter(() => act(fixer, id, "messages", { body: "Must be the cable", note: true })), {}, "no answer to what they said as the reporter");
  await act(helper, id, "messages", { body: "When?", note: true });
  assert.deepEqual(await mailsAfter(() => act(fixer, id, "messages", { body: "Today", note: true })), { helper: "fixer heeft een notitie geschreven" });
  assert.match(textFor(helper), /\nJe krijgt deze mail omdat je hier zelf iets schreef\.$/);
});

test("whoever gave it away or stopped helping hears one more message, until they write something again", async () => {
  const id = await report(jan);
  const mails = (who: Somebody, body: string, more: object = { note: true }) => mailsAfter(() => act(who, id, "messages", { body, ...more }));
  const assign = (to: Somebody) => ok(lead("PUT", `/api/tickets/${id}/assignee`, { userId: to.id }));
  const by = (who: string, ...to: string[]) => Object.fromEntries(to.map((name) => [name, name === "helper" ? `${who} heeft een notitie geschreven` : `${who} wrote a note`]));

  // The question comes back to who gave it away with a question. After that it is up to the new one.
  await act(fixer, id, "take");
  await mails(lead, "Which one?", { waiting: true });
  await mails(fixer, "Can the helper do this?");
  await assign(helper);
  assert.deepEqual([await mails(helper, "Yes, how?"), await mails(helper, "Found it")], [by("helper", "lead", "fixer"), by("helper", "lead")], "the lead never had it");
  await mails(fixer, "In the cupboard");
  assert.deepEqual([await mails(helper, "Thanks"), await mails(helper, "Done")], [by("helper", "fixer"), by("helper", "fixer")]);

  await act(helper, id, "helpers", { userId: fixer.id });
  await mails(fixer, "Shall I bring it?");
  await ok(fixer("DELETE", `/api/tickets/${id}/helpers/${fixer.id}`));
  assert.deepEqual([await mails(helper, "No need"), await mails(helper, "I have one")], [by("helper", "fixer"), {}]);

  await act(helper, id, "release");
  assert.deepEqual([await mails(lead, "Who can do this?"), await mails(lead, "Anyone?")], [by("lead", "helper", "fixer"), {}]);
  await mails(helper, "It only needs a new plug");
  await act(fixer, id, "take");
  assert.deepEqual([await mails(fixer, "I have one"), await mails(fixer, "It works")], [by("fixer", "helper", "lead"), by("fixer", "helper", "lead")], "wrote that after giving it back");
});

test("the words with a request for help are no answer to who does not hear them", async () => {
  const id = await report(jan);
  const note = (who: Somebody, body: string) => mailsAfter(() => act(who, id, "messages", { body, note: true }));
  await act(lead, id, "take");
  await note(lead, "Will it be done on Saturday?");
  await ok(lead("PUT", `/api/tickets/${id}/assignee`, { userId: fixer.id }));
  await act(fixer, id, "helpers", { userId: helper.id, body: "Can you help on Friday?" });
  assert.deepEqual(await note(fixer, "Yes. Shall I buy wood for it?"), { helper: "fixer heeft een notitie geschreven", lead: "fixer wrote a note" });
  await note(admin, "Can we use the stage?");
  await act(fixer, id, "helpers", { userId: lead.id, body: "Do you have the key?" });
  await note(lead, "Yes");
  assert.deepEqual(await note(fixer, "On Monday"), { boss: "fixer wrote a note", helper: "fixer heeft een notitie geschreven", lead: "fixer wrote a note" }, "the lead wrote after that");
});

test("what somebody says after a request for help is an answer, except the words with their own request", async () => {
  const id = await report(jan);
  const heard = async (who: Somebody, body: string, note = true) => Object.keys(await mailsAfter(() => act(who, id, "messages", { body, note }))).sort();
  await act(fixer, id, "take");
  await heard(lead, "Is it the left one?", false);
  await act(fixer, id, "helpers", { userId: helper.id, body: "Can you help on Friday?" });
  assert.deepEqual(await heard(jan, "Yes, the left one", false), ["fixer", "helper", "lead"]);
  await heard(fixer, "I will come on Monday", false);
  assert.deepEqual(await heard(jan, "Thanks!", false), ["fixer", "helper"], "jan does not see the words, their reply is no part of them");
  await heard(lead, "Will it be done on Saturday?");
  await act(helper, id, "helpers", { userId: admin.id });
  assert.deepEqual(await heard(fixer, "No, on Tuesday"), ["boss", "helper", "lead"]);
  await heard(helper, "Fine");
  assert.deepEqual(await heard(fixer, "See you then"), ["boss", "helper"], "somebody else asked for help");
});

test("whoever gave it away only hears one message of who has it now", async () => {
  const id = await report(jan);
  const mails = (who: Somebody, body: string, more: object = { note: true }) => mailsAfter(() => act(who, id, "messages", { body, ...more }));
  const assign = (to: Somebody) => ok(lead("PUT", `/api/tickets/${id}/assignee`, { userId: to.id }));
  const by = (who: string, ...to: string[]) => Object.fromEntries(to.map((name) => [name, name === "helper" ? `${who} heeft een notitie geschreven` : `${who} wrote a note`]));

  await act(fixer, id, "take");
  await mails(fixer, "Since when?", { waiting: true });
  await mails(fixer, "I am away next week");
  await assign(helper);
  assert.deepEqual(await mails(jan, "Since Monday", {}), { helper: "jan heeft gereageerd" });
  assert.deepEqual(await mails(admin, "Good luck"), by("boss", "helper"));
  assert.deepEqual([await mails(helper, "Which cable was it?"), await mails(helper, "Found it")], [by("helper", "fixer", "boss"), by("helper", "boss")]);
  await assign(admin);
  assert.deepEqual([await mails(admin, "Where is the key?"), await mails(admin, "I have it")], [by("boss", "fixer", "helper"), {}], "fixer did not hear boss before");

  await mails(fixer, "I am back");
  assert.deepEqual(await mails(lead, "Good"), by("lead", "fixer", "boss"));
  await mails(admin, "It is nearly done");
  await assign(lead);
  assert.deepEqual(await mails(lead, "I will do the rest"), by("lead", "boss", "helper"), "fixer had their answer");
});

test("opened again: what was asked before that has had its answer", async () => {
  const id = await report(jan);
  await act(fixer, id, "take");
  await act(admin, id, "messages", { body: "It is in the cupboard", note: true });
  await act(fixer, id, "helpers", { userId: helper.id });
  await act(helper, id, "messages", { body: "I cannot come", note: true });
  await ok(helper("DELETE", `/api/tickets/${id}/helpers/${helper.id}`));
  await act(lead, id, "messages", { body: "Did you try the left one?" });
  await act(fixer, id, "close");
  assert.deepEqual(await mailsAfter(() => act(jan, id, "messages", { body: "Yes, that works" })), { fixer: "jan replied", lead: "jan replied" }, "also when it was closed meanwhile");
  await act(jan, id, "reopen", { body: "It is back" });
  assert.deepEqual(await mailsAfter(() => act(fixer, id, "messages", { body: "I will look tonight", note: true })), {});
  assert.deepEqual(await mailsAfter(() => act(jan, id, "messages", { body: "Great" })), { fixer: "jan replied" });
});

test("whoever can take it hears how to turn that off, also when they wrote something there", async () => {
  const id = await report(jan);
  const mails = (who: Somebody, body: string) => mailsAfter(() => act(who, id, "messages", { body }));
  await mails(fixer, "Since when?");
  assert.deepEqual(await mails(jan, "Friday"), { fixer: "jan replied", helper: "jan heeft gereageerd" });
  assert.match(textFor(fixer), /\nYou get this mail because you can take this report\. You can turn off mail about new reports in Rond, under Team\.$/);
  await ok(fixer("PUT", "/api/team/me", { mailNew: false }));
  assert.deepEqual(await mails(jan, "Anyone?"), { fixer: "jan replied", helper: "jan heeft gereageerd" });
  const asked = /\nYou get this mail because you wrote something here yourself\.$/;
  assert.match(textFor(fixer), asked);
  await ok(fixer("PUT", "/api/team/me", { mailNew: true }));
  await act(helper, id, "take");
  assert.deepEqual(await mails(jan, "Great"), { fixer: "jan replied", helper: "jan heeft gereageerd" });
  assert.match(textFor(fixer), asked, "somebody has it");

  await ok(helper("PUT", "/api/team/me", { categoryIds: [2] }));
  const own = await report(helper, { categoryId: 2 });
  await act(fixer, own, "messages", { body: "Since when?" });
  assert.deepEqual(await mailsAfter(() => act(helper, own, "messages", { body: "Friday" })), { fixer: "helper replied" });
  assert.match(textFor(fixer), /\nYou get this mail because you can take this report\./, "nobody else in that category");
});

test("nobody on it: a reply goes to who gets new reports", async () => {
  const id = await report(jan);
  assert.deepEqual(await mailsAfter(() => act(jan, id, "close")), {});
  await act(jan, id, "reopen", { body: "Sorry" });
  assert.deepEqual(await mailsAfter(() => act(jan, id, "messages", { body: "Anyone?" })), { fixer: "jan replied", helper: "jan heeft gereageerd" });
  assert.deepEqual(await mailsAfter(() => act(lead, id, "messages", { body: "Who is this for?", note: true })), {});
  await act(jan, id, "close");
  assert.deepEqual(await mailsAfter(() => act(jan, id, "reopen", { body: "Oh no" })), { fixer: "This report is open again", helper: "Deze melding is weer open" });
});

test("moved while nobody works on it: the people of the new category hear about it", async () => {
  const [web, both, off] = [somebody(t, "web", ["fixer"], { language: "nl" }), somebody(t, "both", ["fixer"]), somebody(t, "off", ["fixer"])];
  await ok(helper("PUT", "/api/team/me", { categoryIds: [1] }));
  await ok(web("PUT", "/api/team/me", { categoryIds: [3] }));
  await ok(both("PUT", "/api/team/me", { categoryIds: [1, 3] }));
  await ok(off("PUT", "/api/team/me", { categoryIds: [3], mailNew: false }));
  const move = (who: Somebody, id: number, categoryId: number) => () => ok(who("PATCH", `/api/tickets/${id}`, { categoryId }));

  const id = await report(jan);
  assert.deepEqual(await mailsAfter(move(fixer, id, 3)), { web: "fixer heeft deze melding verplaatst naar Website en app" }, "not who already heard about it, or does not want to");
  assert.match(sent[0]!.text, /Pak jij hem op\?\n\n> Nothing on microphone 2\n/);
  assert.deepEqual(await mailsAfter(move(both, id, 1)), { helper: "both heeft deze melding verplaatst naar Studio en uitzending" });
  assert.deepEqual(await mailsAfter(move(web, id, 1)), {}, "it is there already");
  assert.deepEqual(await mailsAfter(move(helper, id, 3)), { web: "helper heeft deze melding verplaatst naar Website en app" });
  assert.deepEqual(await mailsAfter(move(web, id, 2)), { fixer: "web moved this report to Workplace and account", helper: "web heeft deze melding verplaatst naar Werkplek en account" }, "nobody there: all fixers");
  assert.deepEqual(await mailsAfter(move(web, id, 3)), {}, "so they have all heard about it");
  await ok(lead("PUT", "/api/team/me", { categoryIds: [4] }));
  assert.deepEqual(await mailsAfter(move(lead, id, 4)), {}, "who moves it to a category of their own wants to do it");
  await act(fixer, id, "helpers", { userId: lead.id });
  assert.deepEqual(await mailsAfter(move(fixer, id, 3)), {}, "somebody was asked for help, so it is not free");

  const { messageId } = t.p.ctx.db.prepare("SELECT MIN(id) AS messageId FROM ticket_messages WHERE event ->> 'categoryId' = 2").get() as { messageId: number };
  assert.match(renderMail(t.p.ctx.db, "moved", { userId: fixer.id, ticketId: id, messageId }, null, NOT_READ)!.message.text, /^web moved this report to Workplace and account\n[^]*\nYou get this mail because new reports in this category come to you\./, "also when it moved on before the mail went out");
});

test("moved to a category with nobody but the person who reported it: somebody else hears about it", async () => {
  const web = somebody(t, "web", ["fixer"]);
  await ok(fixer("PUT", "/api/team/me", { categoryIds: [1] }));
  await ok(helper("PUT", "/api/team/me", { categoryIds: [3] }));
  const move = (who: Somebody, id: number, categoryId: number) => () => ok(who("PATCH", `/api/tickets/${id}`, { categoryId }));
  assert.deepEqual(await mailsAfter(move(lead, await report(helper), 3)), { web: "lead moved this report to Website and app" }, "the fixer already heard about it");
  assert.match(textFor(web), /\nYou get this mail because you can take this report\./, "other reports in this category do not come to them");

  const id = await report(helper, { title: "I can do this one" });
  assert.deepEqual(await mailsAfter(move(helper, id, 3)), {}, "who moves it to a category of their own wants to do it");
  const moved = "lead moved this report to Workplace and account";
  assert.deepEqual(await mailsAfter(move(lead, id, 2)), { fixer: moved, web: moved }, "nobody was told in between");
});

test("given back while a colleague helps: they hear that nobody has it, and the reporter reaches who can take it as well", async () => {
  await ok(helper("PUT", "/api/team/me", { categoryIds: [3], mailNew: false }));
  await ok(fixer("PUT", "/api/team/me", { categoryIds: [1] }));
  const [id, other] = [await report(jan), somebody(t, "other", ["fixer"])];
  await ok(other("PUT", "/api/team/me", { categoryIds: [1] }));
  await act(fixer, id, "take");
  await act(fixer, id, "helpers", { userId: helper.id });
  assert.deepEqual(await mailsAfter(() => act(jan, id, "messages", { body: "Hi" })), { fixer: "jan replied", helper: "jan heeft gereageerd" });

  assert.deepEqual(await mailsAfter(() => act(fixer, id, "release")), { helper: "Deze melding is weer vrij", other: "This report is free again" });
  assert.match(textFor(helper), /\n\nHij ligt nu bij niemand\. Pak jij hem op\?\n[^]*\nJe krijgt deze mail omdat je aan deze melding werkt\.$/);
  assert.deepEqual(await mailsAfter(() => act(jan, id, "messages", { body: "Anyone?" })), { helper: "jan heeft gereageerd", fixer: "jan replied", other: "jan replied" });
  assert.match(textFor(helper), /\n\nHij ligt nu bij niemand\. Pak jij hem op\?\n[^]*\nJe krijgt deze mail omdat je aan deze melding werkt\.$/);
  assert.match(textFor(other), /\nYou get this mail because you can take this report\./);
  await act(other, id, "take");
  assert.deepEqual(await mailsAfter(() => act(jan, id, "messages", { body: "Thanks" })), { helper: "jan heeft gereageerd", other: "jan replied" });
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
      "--\nYou get this mail because new reports in this category come to you. You can turn that off in Rond, under Team. Please answer in Rond: nobody reads replies to this mail.\n",
    ].join("\n\n"),
    html: forFixer.html,
    headers: { "Auto-Submitted": "auto-generated", "X-Auto-Response-Suppress": "OOF, AutoReply" },
    id: forFixer.id,
    date: new Date((t.p.ctx.db.prepare("SELECT created_at FROM tickets").get() as { created_at: string }).created_at),
  });
  assert.match(forFixer.id!, /^[0-9a-f]{32}$/);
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

  // Only somebody without an address in the category: then others hear about it, and they are who the reporter reads about.
  await ok(account("PUT", "/api/team/me", { categoryIds: [] }));
  let goesTo: Person[] = [];
  const mails = await mailsAfter(async () => ({ goesTo } = await ok(jan("POST", "/api/tickets", { categoryId: 3, title: "No sound", body: "x" }), 201)));
  assert.deepEqual([goesTo, Object.keys(mails).sort()], [[fixer.person, helper.person, account.person], ["fixer", "helper", "sam"]]);

  t.p.mail.saveConfig({ enabled: false });
  const id = await report(jan);
  await act(fixer, id, "take");
  assert.equal(waiting(), 0);
});

test("a slow or broken mail server is not in the way of anyone", async () => {
  let [busy, most, patience] = [0, 0, 0];
  let go = () => {};
  const gate = new Promise<void>((resolve) => (go = resolve));
  mailServer(t.p, async (_mail, timeoutMs) => {
    patience = timeoutMs!;
    most = Math.max(most, ++busy);
    await gate;
    busy--;
    throw refusal("451 try later");
  });
  const id = await report(jan);
  while (!busy) await new Promise((resolve) => setTimeout(resolve, 1));
  await act(fixer, id, "take");
  assert.equal((await act(jan, id, "messages", { body: "Hi" })).messages.length, 2);
  assert.equal(waiting(), 4);
  go();
  const untried = () => (t.p.ctx.db.prepare("SELECT COUNT(*) AS n FROM mail_outbox WHERE attempts = 0").get() as { n: number }).n;
  while (untried()) await new Promise((resolve) => setTimeout(resolve, 1));
  assert.deepEqual([most, patience, waiting()], [1, 5 * 60_000, 3], "one at a time, each gets five minutes, and all are kept for later, except that it is new: it is taken");
  assert.deepEqual(await ok(admin("DELETE", `/api/tickets/${id}`)), { ok: true });
  assert.equal(waiting(), 0);
});

/** A ticket with an outbox, without the app: nothing else sends mail and the clock can be set. */
async function withClock(use: (bare: TestPlatform, outbox: Outbox, clock: { minutes: number }) => Promise<void>) {
  const bare = await startTestPlatform({ migrations: MIGRATIONS });
  for (const [list, scope] of [[HANDBOOK_MIGRATIONS, "handbook"], [PROJECT_MIGRATIONS, "projects"], [SOFTWARE_MIGRATIONS, "software"]] as const) migrate(bare.p.ctx.db, list, scope);
  const clock = { minutes: 0 };
  try {
    bare.p.ctx.db.prepare("INSERT INTO tickets (title, body, category_id, created_at) VALUES ('Title', 'Body', 1, '2026-01-01T00:00:00.000Z')").run();
    bare.p.mail.saveConfig({ enabled: true });
    await use(bare, new Outbox(bare.p, () => Date.parse("2026-01-01T00:00:00.000Z") + clock.minutes * 60_000), clock);
  } finally {
    await bare.stop();
  }
}

test("an address that does not exist is dropped at once, everything else is tried again", () =>
  withClock(async ({ p }, outbox) => {
    const readers = ["gone", "relay", "full", "fine"].map((name) => somebody({ p } as TestPlatform, name, ["fixer"]).id);
    const [answers, warnings]: [Record<string, Error>, unknown[]] = [
      { gone: refusal("550 5.1.1 no such person", "RCPT TO"), relay: refusal("554 5.7.1 Relay access denied", "RCPT TO"), full: refusal("452 4.2.2 full", "RCPT TO") },
      [],
    ];
    p.ctx.log.warn = ((about: { err: Error }) => void warnings.push(about.err.message)) as typeof p.ctx.log.warn;
    mailServer(p, ({ to }) => {
      const answer = answers[String(to).split("@")[0]!];
      if (answer) throw answer;
      sent.push({ to } as MailMessage);
    });
    outbox.add(1, null, null, ["new", readers]);
    await outbox.run();
    assert.deepEqual([sent.map((m) => m.to), warnings], [["fine@example.com"], ["550 5.1.1 no such person"]]);
    assert.deepEqual(p.ctx.db.prepare("SELECT user_id AS id, attempts FROM mail_outbox").all().map((r) => ({ ...r })), [{ id: readers[1], attempts: 1 }, { id: readers[2], attempts: 1 }]);

    const refused = () => p.ctx.db.prepare("SELECT mail_refused AS address FROM users WHERE username IN ('gone', 'relay', 'full', 'fine') ORDER BY id").all().map((r) => r.address);
    assert.deepEqual(refused(), ["gone@example.com", null, null, null], "the others can still get it");
    delete answers.gone;
    outbox.add(1, null, null, ["new", [readers[0]!]]);
    await outbox.run();
    assert.deepEqual(refused(), [null, null, null, null], "it exists by now");
  }));

test("no contact with the mail server: two mails find that out, the others wait without losing an attempt", () =>
  withClock(async ({ p }, outbox, clock) => {
    const readers = ["a", "b", "c", "d", "e"].map((name) => somebody({ p } as TestPlatform, name, ["fixer"]).id);
    let tried: string[] = [];
    let down = true;
    mailServer(p, ({ to }) => {
      tried.push(String(to)[0]!);
      if (down || to === "a@example.com") throw new Error("connection timeout");
    });
    const round = async (minutes: number) => {
      clock.minutes = minutes;
      tried = [];
      await outbox.run();
      return tried.join("");
    };
    outbox.add(1, null, null, ["new", readers]);
    assert.deepEqual([await round(0), await round(0.5)], ["ab", ""]);
    assert.equal(await round(1), "cd", "first what was never tried");
    down = false;
    assert.equal(await round(2), "eabcd", "one that keeps failing is not in the way of the others");
    assert.deepEqual(p.ctx.db.prepare("SELECT user_id AS id, attempts, next_at FROM mail_outbox").all().map((r) => ({ ...r })), [{ id: readers[0], attempts: 2, next_at: "2026-01-01T00:07:00.000Z" }]);
  }));

/** One mail to each of these people, and what comes of it: `answers` says what the mail server has against somebody, or against everybody (`all`). */
function mailbag({ p }: TestPlatform, outbox: Outbox, clock: { minutes: number }) {
  const answers: Record<string, Error | undefined> = {};
  let got: string[] = [];
  mailServer(p, ({ to }) => {
    const name = String(to).split("@")[0]!;
    const answer = answers.all ?? answers[name];
    if (answer) throw answer;
    got.push(name);
  });
  return {
    answers,
    add: (name: string) => outbox.add(1, null, null, ["new", [somebody({ p } as TestPlatform, name, ["fixer"]).id]]),
    /** Who gets mail at this moment. */
    async at(minutes: number) {
      clock.minutes = minutes;
      got = [];
      await outbox.run();
      return got.join(" ");
    },
  };
}

test("administrators see how many mails wait once one was tried twice, and why, until nothing waits any more", () =>
  withClock(async (bare, outbox, clock) => {
    const { answers, add, at } = mailbag(bare, outbox, clock);
    const seen = async (minutes: number) => (await at(minutes), outbox.waiting());
    for (const name of ["a", "b", "c"]) add(name);
    answers.all = new HttpError(502, "mail_app_secret");
    assert.deepEqual(await seen(0), { waiting: 0, error: null }, "once can be a hiccup");
    answers.all = Object.assign(new Error("aborted"), { code: "EABORT" });
    assert.deepEqual(await seen(1), { waiting: 3, error: "mail_timeout" }, "also those that did not get a second attempt yet");
    answers.all = refusal("451 4.3.0 try later");
    assert.deepEqual(await seen(6), { waiting: 3, error: "451 4.3.0 try later" });
    assert.deepEqual(new Outbox(bare.p).waiting(), { waiting: 3, error: null }, "after a restart the reason comes with the next attempt");
    add("gone");
    answers.all = refusal("550 5.1.1 no such person", "RCPT TO");
    assert.deepEqual(await seen(7), { waiting: 3, error: "451 4.3.0 try later" }, "that one is dropped, so it is not why the others wait");

    answers.all = undefined;
    answers.b = refusal("452 4.2.2 mailbox full", "RCPT TO");
    add("d");
    assert.deepEqual(await seen(8), { waiting: 1, error: "452 4.2.2 mailbox full" }, "all other mail goes out");
    answers.b = undefined;
    assert.deepEqual(await seen(200), { waiting: 0, error: null });

    const lastAttempt = () => bare.p.ctx.db.prepare("UPDATE mail_outbox SET attempts = 8").run();
    answers.e = refusal("452 4.2.2 mailbox full", "RCPT TO");
    add("e");
    await at(201);
    lastAttempt();
    assert.deepEqual(await seen(202), { waiting: 0, error: null }, "given up, but the mail server works");
    answers.all = new Error("no answer");
    add("f");
    await at(203);
    lastAttempt();
    assert.deepEqual(await seen(204), { waiting: 0, error: "no answer" }, "given up as well, and now nothing goes out");
    answers.all = undefined;
    add("g");
    assert.deepEqual(await seen(205), { waiting: 0, error: null });
  }));

test("the first mail that goes out after the mail server was away takes along what waited, and no other mail does that", () =>
  withClock(async (bare, outbox, clock) => {
    const { answers, add, at } = mailbag(bare, outbox, clock);
    answers.full = refusal("452 4.2.2 mailbox full", "RCPT TO");
    add("full");
    for (const minutes of [0, 1, 6, 21]) await at(minutes);
    add("a");
    assert.equal(await at(22), "a");
    delete answers.full;
    add("b");
    assert.equal(await at(23), "b", "that one waits for something else");
    assert.equal(await at(81), "full");

    answers.all = new Error("no answer");
    add("c");
    for (const minutes of [100, 101, 106, 121, 181]) await at(minutes);
    answers.all = refusal("451 4.3.0 try later");
    add("d");
    assert.equal(await at(200), "", "it is there, but it does not take anything yet");
    delete answers.all;
    assert.equal(await at(201), "d c", "hours before the next attempt");
  }));

test("an attempt is written down before the mail goes out", () =>
  withClock(async ({ p }, outbox, clock) => {
    const { db } = p.ctx;
    const reader = somebody({ p } as TestPlatform, "reader", ["fixer"]).id;
    const add = (attempts: number) => db.prepare("INSERT INTO mail_outbox (kind, user_id, ticket_id, attempts, next_at) VALUES ('new', ?, 1, ?, '2026-01-01T00:00:00.000Z')").run(reader, attempts);
    const rows = () => db.prepare("SELECT attempts, next_at AS next FROM mail_outbox").all().map((r) => ({ ...r }));
    const during: unknown[] = [];
    mailServer(p, () => during.push(rows()));

    add(0);
    await outbox.run();
    assert.deepEqual(during.splice(0), [[{ attempts: 1, next: "2026-01-01T00:01:00.000Z" }]]);
    add(8);
    await outbox.run();
    assert.deepEqual([during.splice(0), rows()], [[[]], []], "the last attempt is not made again when Rond stops halfway");

    const diskFull = (at: string) => db.exec(`CREATE TRIGGER disk_full BEFORE ${at} ON mail_outbox BEGIN SELECT RAISE(ABORT, 'disk is full'); END`);
    add(0);
    diskFull("UPDATE");
    await assert.rejects(outbox.run(), /disk is full/);
    assert.deepEqual([during, rows().length], [[], 1], "nothing goes out when that is not possible");
    db.exec("DROP TRIGGER disk_full");
    diskFull("DELETE");
    await assert.rejects(outbox.run(), /disk is full/);
    clock.minutes = 0.5;
    await outbox.run();
    assert.equal(during.length, 1, "full while it was on its way: not again every half minute");
  }));

test("mail that is turned off, or another mail server, counts from the next mail on", () =>
  withClock(async ({ p }, outbox) => {
    const readers = ["a", "b", "c", "d"].map((name) => somebody({ p } as TestPlatform, name, ["fixer"]).id);
    const [first, second] = [await startSmtpMock(), await startSmtpMock()];
    try {
      p.mail.saveConfig(smtpMockConfig(first));
      first.onMail = () => p.mail.saveConfig(smtpMockConfig(second));
      second.onMail = () => second.mails.length === 2 && p.mail.saveConfig({ ...smtpMockConfig(second), enabled: false });
      outbox.add(1, null, null, ["new", readers]);
      await outbox.run();
      assert.deepEqual([first, second].map(({ mails }) => mails.map(({ to }) => to[0]![0]).join("")), ["a", "bc"]);
      assert.deepEqual([second.connections, waiting(p)], [1, 0]);
    } finally {
      await Promise.all([first.close(), second.close()]);
    }
  }));

test("through Microsoft 365: only an address that it refuses is dropped, a permission that is not there yet is waited for", () =>
  withClock(async ({ p }, outbox, clock) => {
    const graph = await startGraphMock();
    try {
      Object.assign(process.env, { ROND_SSO_AUTHORITY: `${graph.base}/login`, ROND_GRAPH_URL: `${graph.base}/graph/v1.0` });
      p.sso.saveConfig({ tenantId: "11111111-2222-3333-4444-555555555555", clientId: "app", clientSecret: "secret" });
      p.mail.saveConfig({ enabled: true, via: "microsoft", mailbox: "support@example.com" });
      const round = async (status: number, code: string) => {
        graph.mailSays = [status, { error: { code } }];
        await outbox.run();
        return waiting(p);
      };
      outbox.add(1, null, null, ["new", ["a", "b", "c"].map((name) => somebody({ p } as TestPlatform, name, ["fixer"]).id)]);
      assert.equal(await round(403, "ErrorAccessDenied"), 3);
      graph.mailSays = null;
      clock.minutes = 1;
      await outbox.run();
      assert.deepEqual([graph.mails.map(({ mailbox, raw }) => [mailbox, /^To: (.*)\r$/m.exec(raw)![1]]), waiting(p)], [["c", "a", "b"].map((name) => ["support@example.com", `${name}@example.com`]), 0]);
      for (const header of [/^Auto-Submitted: auto-generated\r$/m, /^X-Auto-Response-Suppress: OOF, AutoReply\r$/m, /^Message-ID: <[0-9a-f]{32}@example\.com>\r$/m]) assert.match(graph.mails[0]!.raw, header);

      outbox.add(1, null, null, ["new", [somebody({ p } as TestPlatform, "gone", ["fixer"]).id]]);
      assert.equal(await round(400, "ErrorInvalidRecipients"), 0);
    } finally {
      await graph.close();
    }
  }));

test("what waited so long that it is no longer so is not sent, and the rest comes in the order in which it happened", async () => {
  mailServer(t.p, () => {
    throw new Error("connection timeout");
  });
  const id = await report(jan);
  await ok(lead("PUT", `/api/tickets/${id}/assignee`, { userId: fixer.id }));
  await ok(lead("PUT", `/api/tickets/${id}/assignee`, { userId: helper.id }));
  await act(helper, id, "helpers", { userId: fixer.id });
  await act(helper, id, "messages", { body: "On my way" });
  await act(helper, id, "close", { body: "New cable" });
  const free = await report(jan, { title: "Still free" });
  while (t.p.ctx.db.prepare("SELECT 1 FROM mail_outbox WHERE next_at <= strftime('%FT%H:%M:%fZ', 'now')").get()) await new Promise((resolve) => setTimeout(resolve, 1));

  mailServer(t.p, (mail) => sent.push(mail));
  // The mail server is back. The oldest was tried most, and "done" least.
  t.p.ctx.db.prepare("UPDATE mail_outbox SET attempts = 100 - id, next_at = strftime('%FT%H:%M:%fZ', 'now')").run();
  await report(jan, { title: "This one wakes it up" });
  await allSent();
  const got = (who: Somebody, about = id) => sent.filter((m) => m.subject!.startsWith(`[#${about}]`) && m.to === `${who.person.name}@example.com`).map((m) => m.text.split("\n")[0]);
  assert.deepEqual(got(jan), ["helper heeft gereageerd op je melding", "Je melding is rond"]);
  assert.deepEqual(got(fixer), ["This report is no longer with you", "helper closed this report"]);
  assert.deepEqual(got(helper), []);
  assert.deepEqual(got(fixer, free), ["New report: Studio and broadcast"], "that one is still new");
  for (const kind of ["new", "moved", "returned"] as const)
    assert.deepEqual([id, free].map((ticketId) => !!renderMail(t.p.ctx.db, kind, { userId: fixer.id, ticketId, messageId: null }, null, NOT_READ)), [false, true], kind);
});

test("picking the next mail does not go through all others for every one of them: after an outage thousands can wait", async () => {
  const { db } = t.p.ctx;
  const prepare = db.prepare.bind(db);
  const asked = new Set<string>();
  db.prepare = (sql) => prepare((asked.add(sql), sql));
  await mailsAfter(() => report(jan));
  const next = [...asked].find((sql) => sql.includes("ORDER BY EXISTS"))!;
  const steps = (prepare(`EXPLAIN QUERY PLAN ${next}`).all() as { detail: string }[]).map((step) => step.detail);
  assert.ok(steps.some((step) => step.startsWith("SEARCH e USING COVERING INDEX mail_outbox_reader (user_id=? AND ticket_id=?")), steps.join("\n"));
});

test("tried again after 1, 5, 15 and 60 minutes and 6, 12, 24 and 24 hours, then dropped", () =>
  withClock(async (bare, outbox, clock) => {
    const { db, log } = bare.p.ctx;
    const [reader, author] = [somebody(bare, "reader", ["fixer"]), somebody(bare, "author", ["fixer"])];
    const insert = db.prepare("INSERT INTO ticket_messages (ticket_id, kind, internal, author_id, body, created_at) VALUES (1, 'note', 1, ?, 'Hi', '2026-01-01T00:00:00.000Z')");
    const note = Number(insert.run(author.id).lastInsertRowid);
    const tries: number[] = [];
    const copies = new Set<string>();
    const warnings: unknown[] = [];
    log.warn = ((about: unknown) => void warnings.push(about)) as typeof log.warn;
    mailServer(bare.p, ({ id, date }) => {
      tries.push(clock.minutes);
      copies.add(`${id} ${date!.toISOString()}`);
      throw new Error("no answer");
    });
    outbox.add(1, note, author.id, ["note", [reader.id, author.id, null, reader.id]]);
    for (; clock.minutes <= 4100; clock.minutes++) await outbox.run();
    assert.deepEqual(tries, [0, 1, 6, 21, 81, 441, 1161, 2601, 4041], "almost three days, so it is still there after a weekend");
    assert.equal(copies.size, 1, "mail systems can see that it is the same mail");
    assert.deepEqual([waiting(bare.p), warnings.length], [0, 1]);
    assert.deepEqual(outbox.waiting(), { waiting: 0, error: "no answer" }, "nothing waits any more, and still it does not work");

    // The mail server is back a minute later, but this person may not read notes any more.
    const got: unknown[] = [];
    outbox.add(1, note, author.id, ["note", [reader.id]]);
    await outbox.run();
    assert.equal(waiting(bare.p), 1);
    assert.deepEqual(outbox.waiting(), { waiting: 0, error: "no answer" }, "also when the next one was tried only once");
    db.prepare("UPDATE users SET roles = ? WHERE id = ?").run(serializeRoles([]), reader.id);
    mailServer(bare.p, (mail) => got.push(mail));
    clock.minutes += 1;
    await outbox.run();
    assert.deepEqual([got, waiting(bare.p)], [[], 0]);

    outbox.add(1, note, author.id, ["note", [reader.id]]);
    bare.p.mail.saveConfig({ enabled: false });
    await outbox.run();
    assert.deepEqual([got, waiting(bare.p)], [[], 0], "turned off: what was waiting is gone");
    assert.deepEqual([warnings.at(-1), outbox.waiting()], [{ mails: 1 }, { waiting: 0, error: null }], "the log says how many, and nobody has to look at the mail server");
  }));

test("after a repair everything that waits goes at once: other settings, or a test mail that arrived", async () => {
  let broken = true;
  mailServer(t.p, (mail) => {
    if (broken) throw new Error("no answer");
    sent.push(mail);
  });
  const settings = (url: string) => async () => admin("PUT", url, await ok<object>(admin("GET", url)));
  const testMail = () => admin("POST", "/api/settings/mail/test", { to: "boss@example.com" });
  /** What waits, after everything that was due had its turn. */
  const left = async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
    return t.p.ctx.db.prepare("SELECT attempts, next_at AS next FROM mail_outbox").all().map((r) => ({ ...r }));
  };
  for (const [i, repair] of [settings("/api/settings/mail"), settings("/api/settings/sso"), testMail].entries()) {
    [broken, sent] = [true, []];
    await report(jan, { title: `No sound (${i})` });
    await left();
    t.p.ctx.db.prepare("UPDATE mail_outbox SET attempts = 8, next_at = '2999-01-01T00:00:00.000Z'").run();
    assert.equal((await ok<{ ok: boolean }>(testMail())).ok, false);
    assert.deepEqual(await left(), Array(2).fill({ attempts: 8, next: "2999-01-01T00:00:00.000Z" }), "a test mail that was refused is no repair");
    assert.deepEqual(await ok(admin("GET", "/api/settings/mail/waiting")), { waiting: 2, error: "no answer" });
    await ok(settings("/api/settings/mail")());
    assert.deepEqual((await left()).map((r) => r.attempts), [1, 1], "it still does not work, but that was not the last attempt");
    broken = false;
    await ok(repair());
    for (let i = 0; i < 100 && waiting(); i++) await new Promise((resolve) => setTimeout(resolve, 10));
    assert.deepEqual(sent.map((m) => m.to).filter((to) => to !== "boss@example.com"), ["fixer@example.com", "helper@example.com"]);
    assert.deepEqual(await ok(admin("GET", "/api/settings/mail/waiting")), { waiting: 0, error: null });
  }
});

test("stopping waits for the mail that is on its way, and starts no other", async () => {
  let go = () => {};
  const gate = new Promise<void>((resolve) => (go = resolve));
  const onItsWay = new Promise<void>((resolve) => {
    mailServer(t.p, (mail) => (sent.push(mail), resolve(), gate));
  });
  await report(jan);
  await onItsWay;
  const stopped = t.p.server.close().then(() => "stopped");
  assert.equal(await Promise.race([stopped, new Promise((resolve) => setTimeout(resolve, 30, "waiting"))]), "waiting");
  go();
  await stopped;
  assert.deepEqual([sent.map((m) => m.to), waiting()], [["fixer@example.com"], 1]);
});

test("mail that was waiting when Rond stopped goes out after the start, unless that was days ago", async () => {
  mailServer(t.p, () => Promise.reject(new Error("no")));
  for (const title of ["No sound", "No light"]) await report(jan, { title });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(waiting(), 4);
  await t.p.server.close();

  const smtp = await startSmtpMock();
  try {
    t.p.mail.saveConfig(smtpMockConfig(smtp));
    const daysAgo = t.p.ctx.db.prepare("UPDATE mail_outbox SET next_at = strftime('%FT%H:%M:%fZ', 'now', ?) WHERE ticket_id = ?");
    daysAgo.run("-70 hours", 1);
    daysAgo.run("-74 hours", 2);
    // Tried so often that it is not its turn yet. Maybe only because there was no mail server.
    t.p.ctx.db.prepare("UPDATE mail_outbox SET attempts = 5, next_at = '2999-01-01T00:00:00.000Z' WHERE ticket_id = 1 AND user_id = ?").run(fixer.id);
    t = await startRond(t.root);
    for (let i = 0; i < 200 && waiting(); i++) await new Promise((resolve) => setTimeout(resolve, 10));
    assert.deepEqual([smtp.mails.map((m) => m.to), smtp.connections], [[["helper@example.com"], ["fixer@example.com"]], 1]);
    const { raw } = smtp.mails[0]!;
    for (const part of [/^Auto-Submitted: auto-generated\r$/m, /^X-Auto-Response-Suppress: OOF, AutoReply\r$/m, /^Subject: \[#1\] No sound\r$/m, /^From: Rond <rond@example\.com>\r$/m, /^Content-Type: multipart\/alternative/m, /^Content-Type: text\/plain/m, /^Content-Type: text\/html/m]) assert.match(raw, part);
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
    for (const v of values(text)) assert.ok(["{{actor}}", "{{person}}", "{{category}}", "{{count}}", "{{name}}", "{{number}}", "{{mailbox}}", "{{files}}", "{{software}}", "{{address}}", "{{long}}"].includes(v), `${key}: ${v}`);
  }
});

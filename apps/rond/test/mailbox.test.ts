/** From a mail to a ticket, with the whole of Rond and a stand-in for Microsoft: what becomes of every kind of mail. */
import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { forged, inside, outside, put, type Post } from "../../../packages/platform/test/mail-lines.ts";
import { received, type Delivery } from "../../../packages/platform/test/mailbox-mock.ts";
import { AttachmentStore } from "../server/attachments.ts";
import { renderMail } from "../server/mail/render.ts";
import { MIGRATIONS } from "../server/schema.ts";
import { TicketWork } from "../server/ticket-work.ts";
import { jpeg, ok, png, refused, report, upload, type Somebody } from "./helpers.ts";
import { BOX, MailWorld, type Piled } from "./mailbox-world.ts";

let w: MailWorld;
let [jan, fixer] = [] as unknown as Somebody[];
test.beforeEach(async () => {
  w = await MailWorld.start();
  jan = w.person("jan", [], "nl");
  fixer = w.person("fixer", ["fixer"]);
  await w.on();
});
test.afterEach(() => w.stop());

const outsider: Delivery = { from: "piet@example.net", name: "Piet", headers: outside };
/** Exchange does not say for sure that this colleague sent it. */
const unsure = (post: Post) => put(inside(post), "X-MS-Exchange-CrossTenant-FromEntityHeader", "Internet");
/** The mails that went out, without those to administrators: to whom, the first line under the bar, and all of it. */
const mails = () =>
  w.graph.mails
    .map(({ raw }) => {
      const { to, text } = received(raw);
      return { to: to.split("@")[0], says: text.split("\r\n")[2], text, raw };
    })
    .filter((mail) => mail.to !== "alerts");
/** So many seconds from now by the clock of Exchange, but it is there already. */
const later = (seconds: number) => ({ at: Date.now() + seconds * 1000, visible: 0 });
const lastTo = (who: Somebody) => mails().findLast((mail) => mail.to === who.person.name)!;
const act = (who: Somebody, id: number, action: string, body?: unknown) => ok(who("POST", `/api/tickets/${id}/${action}`, body));
const files = () => readdirSync(join(w.t.root, "data", "attachments"));

test("a mail of a colleague becomes a ticket: they get the number, and the fixers hear that it is there", async () => {
  await w.mail({ subject: "RE: FW: Geen geluid", text: "Microfoon 2 doet niets.\r\n\r\nVerstuurd vanaf mijn iPhone" });
  assert.deepEqual(w.became(), ["ticket #1"]);
  const ticket = await w.ticket();
  assert.deepEqual([ticket.title, ticket.body, ticket.reporter, ticket.category.id, ticket.status], ["Geen geluid", "Microfoon 2 doet niets.", jan.person, 1, "new"]);
  assert.deepEqual(ticket.mail, { at: w.box.items[0]!.fields.receivedDateTime });
  assert.deepEqual(mails().map(({ to, says }) => [to, says]), [["jan", "We hebben je mail"], ["fixer", "New report: Studio and broadcast"]]);
  // The next looks find the same mail, still unread. And a restart changes nothing.
  await w.look();
  await w.look();
  assert.deepEqual([w.count("tickets"), w.graph.mails.length], [1, 2]);
  // The same words in another mail are another report: he sent it twice.
  await w.mail({ subject: "RE: FW: Geen geluid", text: "Microfoon 2 doet niets." });
  assert.equal(w.count("tickets"), 2);
});

test("the confirmation: one, as an answer to the mail, that says what did not come along", async () => {
  const [bytes, theirs] = [Buffer.from("a"), "<his@example.com>"];
  await w.mail({ messageId: theirs, text: "Microfoon 2 doet niets.", files: [{ name: "a.pdf", bytes }, { name: "setup.exe", bytes }, { name: "mail.msg", type: "item" }] });
  const [confirmation, more] = mails().filter((mail) => mail.to === "jan");
  assert.equal(more, undefined);
  for (const line of [/^Subject: \[#1\] Geen geluid\r$/m, /^In-Reply-To: <his@example\.com>\r$/m, /^References: <his@example\.com>\r$/m, /^Reply-To: support@example\.com\r$/m, /^Auto-Submitted: auto-replied\r$/m, /^X-Auto-Response-Suppress: OOF, AutoReply\r$/m])
    assert.match(confirmation!.raw, line);
  const made = () => renderMail(w.db, "received", { userId: jan.id, ticketId: 1, messageId: null }, "https://rond.example.com", { address: BOX, reads: true })!.message;
  assert.deepEqual(made().text.split("\n\n"), [
    "-- Rond: typ je antwoord boven deze regel. --",
    "We hebben je mail",
    "Het is nu melding 1. Iemand van het team kijkt ernaar. Je hoort van ons zodra er nieuws is.",
    "Dit kon niet mee: setup.exe, mail.msg. Stuur het kleiner, of als pdf of foto.",
    "Nog iets vergeten, of een foto erbij? Antwoord gewoon op deze mail.",
    "Dit hebben we:",
    "> Microfoon 2 doet niets.",
    "Er hoort een bestand bij. Dat vind je in Rond.",
    "Openen in Rond: https://rond.example.com/tickets/1",
    "--\nJe krijgt deze mail omdat je support@example.com hebt gemaild. Je kunt gewoon antwoorden op deze mail, vanaf jan@example.com.\n",
  ]);
  // The mail to the fixers answers nothing. And there is no confirmation for an answer, for what waits, or for anybody outside.
  assert.deepEqual([/^In-Reply-To:/m.test(lastTo(fixer).raw), /^Auto-Submitted: auto-generated\r$/m.test(lastTo(fixer).raw)], [false, true]);
  w.box.answer(confirmation!.raw);
  w.box.deliver({ headers: unsure });
  w.box.deliver(outsider);
  await w.look();
  assert.deepEqual([w.became(), mails().filter((mail) => mail.to !== "fixer").length], [["ticket #1", "answer #1", "waiting unsure", "quiet outside"], 1]);
  // The mail server was away for a while: it still answers the first mail. Also when somebody added an older one by hand.
  assert.equal(made().inReplyTo, theirs);
  w.db.exec("UPDATE mail_in SET id = 0 WHERE state = 'answer'");
  assert.equal(made().inReplyTo, theirs);

  // An id that would break the header lines is not used. And Rond could not find out which files there were.
  w.box.play(/\/attachments\?/, "ErrorInternalServerError", 2);
  await w.mail({ messageId: "<a b>\r\nBcc: x@example.com", subject: "Zonder lijst" });
  w.db.exec("UPDATE mail_in SET tries = 3, next_try_at = NULL WHERE state = 'new'");
  await w.look();
  const { raw, text: said } = lastTo(jan);
  assert.match(said, /Rond kon niet zien of er bestanden bij je mail zaten\./);
  assert.doesNotMatch(raw.split("\r\n\r\n")[0]!, /^(In-Reply-To|References|Bcc):/m);
  assert.match(raw, /^Auto-Submitted: auto-generated\r$/m);
});

test("the same mail once more, with another id: nothing, unless nobody could trust the first copy", async () => {
  const same = { messageId: "<one@example.com>", at: Date.now() };
  await w.mail(same);
  await w.mail(same);
  assert.deepEqual(w.became(), ["ticket #1", "quiet again #1"]);
  const other = { messageId: "<two@example.com>", at: Date.now(), subject: "Geen beeld" };
  await w.mail({ ...other, headers: unsure });
  assert.deepEqual(w.became().slice(2), ["waiting unsure"]);
  await w.mail(other);
  assert.deepEqual(w.became().slice(2), ["quiet again #2", "ticket #2"], "and the first copy has nothing left to wait for");
  // Whoever sends it chooses that id. So somebody else, or another moment, is another mail.
  const third = { messageId: "<three@example.com>", at: Date.now() };
  await w.mail({ ...third, from: "new@example.com", headers: unsure });
  await w.mail({ ...third, at: third.at + 1000, visible: 0, headers: unsure });
  await w.mail({ ...third, at: third.at + 2000, visible: 0 });
  await w.mail({ ...third, at: third.at + 2000, visible: 0, from: "new@example.com" });
  await w.mail({ ...third, at: third.at + 3000, visible: 0 });
  assert.deepEqual(w.became().slice(4), ["waiting unsure", "waiting unsure", "ticket #3", "ticket #4", "ticket #5"]);
});

test("from outside: nobody hears anything, and only a colleague is fetched", async () => {
  for (let n = 0; n < 60; n++) w.box.deliver({ ...outsider, from: `spam${n}@example.net`, at: Date.now() - n });
  await w.mail();
  const page = await w.page();
  assert.deepEqual([page.check, page.other, w.count("tickets"), w.graph.mails.map((mail) => received(mail.raw).to)], [0, 60, 1, ["jan@example.com", "fixer@example.com"]]);
  assert.equal(w.box.asked.filter((url) => /\/messages\/[^/]+\?/.test(url)).length, 1);
  const { other } = await w.piles();
  assert.deepEqual([other.length, other[0]!.reason, other[0]!.text], [50, "outside", null]);
});

test("somebody else in the name of a colleague never gets in, and a colleague that Exchange is not sure of waits", async () => {
  await w.mail({ headers: (post) => outside(post, forged) });
  await w.mail({ headers: unsure, text: "Is dit echt van mij?" });
  await w.mail({ headers: null });
  assert.deepEqual([w.count("tickets"), mails(), w.box.asked.filter((url) => url.includes("/attachments"))], [0, [], []]);
  assert.deepEqual(w.became(), ["quiet outside", "waiting unsure", "waiting unsure"]);
  const { check } = await w.piles();
  const { sender, subject, text, ticket, detail } = check[1]!;
  assert.deepEqual([sender, subject, text, ticket], [{ address: "jan@example.com", name: "Jan Jansen", person: jan.person }, "Geen geluid", "Is dit echt van mij?", null]);
  assert.deepEqual((await w.piles()).other.map((mail) => [mail.reason, mail.sender.address, mail.subject]), [["outside", "jan@example.com", "Geen geluid"]]);
  assert.match(detail!, /^X-MS-Exchange-CrossTenant-FromEntityHeader: Internet$/m);
  assert.doesNotMatch(detail!, /Received:|Subject:|Message-ID:/, "only what the doubt is about");
});

test("a mail that Rond sent itself, an out-of-office message and a newsletter do nothing", async () => {
  await w.mail();
  const { raw } = lastTo(jan);
  w.box.holiday(raw);
  w.box.deliver({ messageId: received(raw).messageId, from: BOX });
  w.box.deliver({ from: "nieuws@example.com", headers: (post) => [...inside(post), { name: "List-Id", value: "<news.example.com>" }] });
  await w.look();
  assert.deepEqual(w.became(), ["ticket #1", "quiet automatic", "quiet own", "quiet automatic"]);
  assert.deepEqual((await w.piles()).other.map((mail) => [mail.reason, mail.sender.address]), [["automatic", "nieuws@example.com"], ["automatic", "jan@example.com"]]);
  assert.equal(w.graph.mails.length, 2);
});

test("a new colleague gets an account, with the language that most people have, and is found at the first sign-in", async () => {
  for (const name of ["piet", "els", "kim"]) w.person(name, [], "nl");
  await w.mail({ from: "Nieuw.Iemand@example.com", name: "Nieuw Iemand" });
  const { id, ...account } = w.db.prepare("SELECT id, username, email, display_name, language, roles, auth_provider, external_id FROM users WHERE username LIKE 'nieuw%'").get() as Record<string, unknown>;
  assert.deepEqual(account, { username: "nieuw.iemand@example.com", email: "nieuw.iemand@example.com", display_name: "Nieuw Iemand", language: "nl", roles: "[]", auth_provider: "entra", external_id: null });
  assert.deepEqual((await w.ticket()).reporter, { id, name: "Nieuw Iemand" });
  const { tenantId } = w.t.p.sso.getConfig();
  assert.deepEqual(w.t.p.sso.resolveUser({ oid: "o", tid: tenantId, preferred_username: "nieuw.iemand@example.com" }, w.t.p.sso.getConfig(), "en"), { ok: true, userId: id });
});

test("Rond cannot tell who it is, or it was not addressed to the mailbox: it waits", async () => {
  // A local account can have any address, so that one never counts.
  w.db.prepare("INSERT INTO users (username, password_hash, email, roles, language) VALUES ('sam@example.com', '!', 'sam@example.com', '[]', 'en')").run();
  await w.mail({ from: "sam@example.com", name: "Sam" });
  await w.mail({ to: ["studio@example.com"] });
  assert.deepEqual(w.became(), ["waiting unknown", "waiting notForUs"]);
  await w.mail({ to: ["jan@example.com"], cc: ["Support@Example.com"] });
  assert.equal(w.became()[2], "ticket #1", "in Cc is addressed too");
  // Exchange can name a colleague without an address. That is never "from outside", and nobody can tell who it is.
  const inside = "/O=EXCHANGELABS/OU=EXCHANGE ADMINISTRATIVE GROUP/CN=RECIPIENTS/CN=JAN";
  await w.mail({ from: inside });
  assert.equal(w.became()[3], "waiting unsure");
  assert.equal((await w.piles()).check[0]!.sender.address, inside);
});

test("somebody puts the address of a colleague in a local account: what that colleague mails stays his own", async () => {
  w.db.prepare("INSERT INTO users (username, password_hash, email, roles, language) VALUES ('evil', '!', 'jan@example.com', '[]', 'en')").run();
  await w.mail();
  assert.deepEqual((await w.ticket()).reporter, jan.person);
});

test("a mail that shows itself late, and one that somebody takes out of the junk mail", async ({ mock }) => {
  const [late, junk] = [w.box.deliver({ subject: "Laat", visible: Date.now() + 60_000 }), w.box.deliver({ subject: "Ongewenst", folder: "junkemail" })];
  await w.mail({ ...later(5), subject: "Op tijd" });
  mock.timers.enable({ apis: ["Date"], now: Date.now() + 61_000 });
  await w.look();
  junk.folder = "inbox";
  await w.look();
  assert.deepEqual([(await w.ticket(1)).title, (await w.ticket(2)).title, (await w.ticket(3)).title, w.count("mail_in")], ["Op tijd", "Laat", "Ongewenst", 3]);
  assert.ok(late);
});

test("the text: only the words, a safe link becomes the real one, and what is too long stays in the mailbox", async () => {
  const wrapped = "https://eur01.safelinks.protection.outlook.com/?url=https%3A%2F%2Fexample.com%2Fa&data=05%7C02&reserved=0";
  await w.mail({ text: `Kijk op ${wrapped}.` });
  assert.equal((await w.ticket()).body, "Kijk op https://example.com/a.");
  const long = "Er is geen geluid. ".repeat(2000);
  await w.mail({ subject: "Lang", text: long });
  const { body, mail } = await w.ticket(2);
  assert.deepEqual([body.length, mail!.cut], [20_000, true]);
  assert.match(lastTo(jan).text, /Niet je hele tekst kon mee\.[^]*\r\nDe rest staat in Rond\./);
  assert.ok(lastTo(fixer).text.length < 6000, "nobody needs all of it in a mail");
  // The page shows the beginning, without signs that turn the reading direction. By hand all of it comes along.
  await w.mail({ to: ["studio@example.com"], subject: "Lang", text: `\u202E${long}` });
  const { id, text } = (await w.piles()).check[0]!;
  assert.equal(text, long.slice(0, 2000));
  assert.equal(w.count("mail_in WHERE LENGTH(text) = 20000"), 1, "no more than what a report can hold");
  assert.deepEqual((await w.page()).lastMail, { at: w.box.items[2]!.fields.receivedDateTime, ticketId: null });
  const kees = w.person("kees");
  const { ticketId } = await ok<{ ticketId: number }>(w.admin("POST", `/api/settings/mailbox/mails/${id}/ticket`, { personId: kees.id }));
  const taken = await w.ticket(ticketId);
  assert.deepEqual([taken.body.length, taken.reporter, taken.mail!.takenInBy], [20_000, kees.person, w.admin.person], "somebody else than who mailed");
  // HTML is never shown, not even when Microsoft gives it in spite of the question.
  await w.mail({ subject: "HTML", fields: { body: { contentType: "html", content: "<b>Hallo</b>" } } });
  assert.equal(w.became()[3], "waiting unreadable");
  assert.equal((await w.piles()).check[0]!.text, null);
  // Too long for a title: then all of it is on top of the text. But not in every answer.
  const subject = "Geen geluid ".repeat(15).trim();
  await w.mail({ subject, text: "In zaal 1." });
  const { id: last, ...ticket } = await w.ticket(ticketId + 1);
  assert.deepEqual([ticket.title.length, ticket.body], [120, `${subject}\n\nIn zaal 1.`]);
  w.box.answer(lastTo(jan).raw, { words: "En in zaal 2." });
  await w.look();
  assert.deepEqual(await w.said(last), [["reply", "jan", "En in zaal 2."]]);
});

test("nothing in it, or encrypted: it waits; only a photo or only a subject is a report", async () => {
  await w.mail({ subject: "RE:", text: "\r\n" });
  await w.mail({ text: "Jan has sent you a protected message.", files: [{ name: "message.rpmsg" }] });
  assert.deepEqual(w.became(), ["waiting empty", "waiting empty"]);
  const [locked] = (await w.piles()).check;
  assert.equal(locked!.text, null, "that sentence is not of Jan");
  await w.mail({ subject: "", text: "", files: [{ name: "IMG_1.jpg", contentType: "image/jpeg", bytes: jpeg() }] });
  await w.mail({ subject: "Kantine: lamp kapot", text: "" });
  const [photo, subject] = [await w.ticket(1), await w.ticket(2)];
  assert.deepEqual([photo.title, photo.body, photo.attachments.length], ["Mail van jan", "(alleen een afbeelding)", 1]);
  assert.deepEqual([subject.title, subject.body], ["Kantine: lamp kapot", "(alleen een onderwerp)"]);
  // As an answer too. But a mail program can put a logo in an answer without a word: that waits.
  const { raw } = lastTo(jan);
  for (const file of [{ name: "a.png", bytes: png() }, { name: "a.png", bytes: png(120, 40) }, { name: "message.rpmsg" }]) w.box.answer(raw, { words: "", files: [{ contentType: "image/png", ...file }] });
  w.box.answer(raw, { words: "Hoi,", files: [{ name: "a.png", contentType: "image/png", bytes: png() }] });
  await w.look();
  assert.deepEqual([w.became().slice(-4), (await w.ticket(2)).messages.map((m) => [m.body, m.attachments.length])], [["answer #2", "waiting empty #2", "waiting empty #2", "answer #2"], [["(alleen een afbeelding)", 1], ["Hoi,", 1]]]);
  // A mail with a signature that a program can check is an ordinary mail.
  await w.mail({ itemClass: "IPM.Note.SMIME.MultipartSigned", text: "Ondertekend.", files: [{ name: "smime.p7s", contentType: "application/pkcs7-signature", bytes: Buffer.from("a") }] });
  assert.equal((await w.ticket(3)).body, "Ondertekend.");
  await w.mail({ text: "", files: [{ name: "setup.exe", bytes: Buffer.from("a") }] });
  assert.equal((await w.ticket(4)).body, "(alleen een bestand)", "also when it stays in the mailbox");
  await ok(w.admin("POST", `/api/settings/mailbox/mails/${locked!.id}/ticket`));
  assert.equal((await w.ticket(5)).body, "(alleen een bestand)");
});

test("files come along: pictures to look at, others to download, and what stays out has its name in the ticket and the mail", async () => {
  const pdf = Buffer.from("%PDF-1.7 a small one");
  const logo = { name: "logo.png", contentType: "image/png", bytes: png(120, 40), isInline: true };
  await w.mail({ files: [{ name: "scherm.jpg", contentType: "image/jpeg", bytes: png() }, logo, { name: "../Bon 12.PDF", bytes: pdf }, { name: "macro.docm", bytes: pdf }, { name: "Kosten $&", type: "link" }] });
  const { attachments, files: others, mail } = await w.ticket();
  assert.deepEqual(attachments.map(({ name, type, width }) => [name, type, width]), [["scherm.png", "image/png", 640]]);
  assert.deepEqual(others.map(({ name, size }) => [name, size]), [["Bon 12.pdf", pdf.length]]);
  assert.deepEqual([mail!.leftOut, mail!.small], [[{ name: "macro.docm", why: "kind" }, { name: "Kosten $&", why: "link" }], 1]);
  assert.match(lastTo(jan).text, /Dit kon niet mee: macro\.docm, Kosten \$&\. Stuur het kleiner, of als pdf of foto\./);
  assert.match(lastTo(fixer).text, /There is a picture with it\. You can see it in Rond\. There is a file with it\. You can find it in Rond\./);

  const url = `/api/attachments/${others[0]!.id}`;
  for (const address of [url, `${url}/small`]) {
    const got = await jan("GET", address);
    assert.deepEqual([got.status, got.headers["content-type"], got.body], [200, "application/octet-stream", pdf.toString()]);
    assert.match(String(got.headers["content-disposition"]), /^attachment; filename="Bon_12\.pdf"/);
    assert.match(String(got.headers["content-security-policy"]), /sandbox/);
  }
  assert.match(String((await jan("GET", `/api/attachments/${attachments[0]!.id}`)).headers["content-disposition"]), /^inline; /);
  await refused(w.person("stranger")("GET", url), 404, "not_found");
  await ok(w.admin("DELETE", "/api/tickets/1"));
  assert.deepEqual(files(), []);
  await w.look();
  assert.equal(w.count("tickets"), 0, "a ticket that somebody deleted does not come back");
});

test("a file with a note is only for colleagues", async () => {
  await w.mail();
  await act(fixer, 1, "take");
  await act(w.admin, 1, "messages", { body: "Look at this.", note: true });
  await w.sent();
  w.box.answer(lastTo(fixer).raw, { words: "The bill.", files: [{ name: "bill.txt", bytes: Buffer.from("a") }] });
  await w.look();
  const { kind, files: [file] } = (await w.ticket()).messages.at(-1)!;
  assert.equal(kind, "note");
  await ok(w.admin("GET", `/api/attachments/${file!.id}`));
  await refused(jan("GET", `/api/attachments/${file!.id}`), 404, "not_found");
});

test("a full disk: the ticket is there, without the file", async ({ mock }) => {
  const room = mock.method(AttachmentStore.prototype, "hasRoom", () => false);
  await w.mail({ files: [{ name: "a.pdf", bytes: Buffer.from("a") }] });
  room.mock.restore();
  assert.deepEqual([(await w.ticket()).mail!.leftOut, files()], [[{ name: "a.pdf", why: "failed" }], []]);
});

test("the reporter answers: a reply with only the new words, a photo along with it, and a closed ticket stays closed", async () => {
  await w.mail();
  w.box.answer(lastTo(jan).raw, { words: "Ook in studio 3." });
  await w.look();
  assert.match(lastTo(fixer).text, /Nobody has it now\. Can you take it\? You do that in Rond\./);
  await act(fixer, 1, "take");
  await act(fixer, 1, "messages", { body: "Which cable?", waiting: true });
  await w.sent();
  w.box.answer(lastTo(jan).raw, { words: "De rode.", files: [{ name: "kabel.jpg", contentType: "image/jpeg", bytes: jpeg() }] });
  await w.look();
  const ticket = await w.ticket();
  const message = ticket.messages.at(-1)!;
  assert.deepEqual([message.kind, message.author, message.body, message.attachments.length, ticket.status], ["reply", jan.person, "De rode.", 1, "busy"]);
  assert.match(message.mail!.at, /Z$/);
  assert.equal(lastTo(fixer).says, "jan replied");
  // A mail program in a language that Rond does not know: the header is what names Rond.
  const { raw } = lastTo(jan);
  w.box.answer(raw, { text: `Of de blauwe.\r\n\r\nLähettäjä: Rond\r\nVastaanottaja: Jan\r\n\r\n${received(raw).text}` });
  await w.look();
  assert.equal((await w.ticket()).messages.at(-1)!.body, "Of de blauwe.");
  // Without the number and what was below it only the header is left. Nobody knows yet in which of two places Microsoft gives that.
  for (const parentsIn of ["headers", "properties"] as const) w.box.answer(raw, { subject: "RE: Geen geluid", text: "Groen.", parentsIn });
  await w.look();
  assert.deepEqual((await w.said()).slice(-2), Array(2).fill(["reply", "jan", "Groen."]));

  await act(fixer, 1, "close", { body: "New cable" });
  await w.sent();
  w.box.answer(lastTo(jan).raw, { words: "Bedankt!" });
  await w.look();
  assert.deepEqual([(await w.ticket()).status, (await w.said()).at(-1)], ["done", ["reply", "jan", "Bedankt!"]]);
  assert.match(lastTo(fixer).text, /This report is done already\. Not solved after all\? Then open it again\./);
  assert.deepEqual(w.became(), ["ticket #1", ...Array(6).fill("answer #1")]);
});

test("a colleague answers: what the mail said decides whether the reporter reads it, and in doubt it is a note", async () => {
  const anna = w.person("anna", ["fixer"]);
  await w.mail();
  await act(fixer, 1, "take");
  w.box.answer(mails().find((mail) => mail.to === "fixer")!.raw, { words: "Which one is it?" });
  await w.look();
  assert.deepEqual(await w.said(), [["reply", "fixer", "Which one is it?"]], "that mail showed what jan reported");
  assert.match(lastTo(jan).text, /fixer heeft gereageerd op je melding[^]*\r\nWhich one is it\?\r\n/);

  await act(anna, 1, "messages", { body: "He always forgets the switch.", note: true });
  await w.sent();
  const before = w.graph.mails.length;
  const about = lastTo(fixer);
  assert.match(about.text, /^-- Rond: type your reply above this line\. Only fixers will read it\. --/);
  w.box.answer(about.raw, { words: "I know." });
  w.box.answer(about.raw, { words: "To jan as well.", to: [BOX, "jan@example.com"] });
  await w.look();
  assert.deepEqual((await w.said()).slice(1), [["note", "anna", "He always forgets the switch."], ["note", "fixer", "I know."], ["note", "fixer", "To jan as well."]]);
  assert.deepEqual([...new Set(mails().slice(before).map((mail) => mail.to))], ["anna"], "jan hears nothing about it");
  assert.ok((await w.ticket(1, jan)).messages.every((m) => m.kind !== "note"));

  // Some programs take the header lines away, others what is below the answer. Either of the two is enough.
  const noLines = { answers: undefined, references: undefined };
  const noQuote = { text: "Only this." };
  for (const half of [noLines, noQuote]) w.box.answer(about.raw, { words: "Only this.", ...half });
  await w.look();
  assert.deepEqual((await w.said()).slice(-2), [["note", "fixer", "Only this."], ["note", "fixer", "Only this."]]);

  // Somebody passes that mail on to jan, who answers it.
  for (const half of [{}, noLines, noQuote]) w.box.answer(about.raw, { words: "I do not!", from: "jan@example.com", ...half });
  await w.look();
  assert.deepEqual(w.became().slice(-3), Array(3).fill("waiting forwardedNote #1"));
  assert.deepEqual((await w.piles()).check[0]!.ticket, { id: 1, title: "Geen geluid" });

  // To jan as well, and he has it already. Of some people Microsoft only gives the user name.
  w.db.prepare("UPDATE users SET email = NULL WHERE id = ?").run(jan.id);
  w.box.deliver({ from: "fixer@example.com", subject: "RE: [#1] Geen geluid", text: "It is on its way.", to: [BOX, "jan@example.com"] });
  await w.look();
  assert.deepEqual((await w.said()).at(-1), ["reply", "fixer", "It is on its way."]);
  await ok(w.admin("DELETE", "/api/tickets/1"));
  assert.equal((await w.piles()).check[0]!.ticket, null, "that one is gone");
});

test("colleagues who mail each other, with the mailbox in Cc: one report, and whoever may see it adds to it", async () => {
  const first = await w.mail({ to: ["fixer@example.com"], cc: [BOX] });
  const all = { answers: first.fields.internetMessageId, subject: "RE: Geen geluid", to: ["jan@example.com"], cc: [BOX] };
  await w.mail({ ...all, from: "fixer@example.com", text: "Is the switch on?" });
  assert.deepEqual([w.became(), await w.said()], [["ticket #1", "answer #1"], [["reply", "fixer", "Is the switch on?"]]]);
  assert.equal(mails().filter((mail) => mail.to === "jan").length, 1, "he has it already, so Rond does not mail it once more");
  w.person("bert");
  await w.mail({ ...all, from: "bert@example.com", text: "Bij mij doet hij het." });
  assert.equal(w.became().at(-1), "waiting notInReport #1");
  assert.ok(!mails().some((mail) => mail.to === "bert"), "and he hears nothing about a report that he may not see");

  // Passing on a mail of somebody outside: all of it is the report, and that person never gets a mail.
  await w.mail({ subject: "FW: Klacht", text: "Kan iemand hier wat mee?\r\n\r\nVan: Luisteraar <luisteraar@example.net>\r\nVerzonden: zaterdag 26 december 2026 9:01\r\nAan: Jan\r\nOnderwerp: Klacht\r\n\r\nHet geluid is te zacht." });
  const { title, body } = await w.ticket(2);
  assert.deepEqual([title, /^Kan iemand hier wat mee\?[^]*luisteraar@example\.net[^]*Het geluid is te zacht\.$/.test(body)], ["Klacht", true]);
  assert.ok(w.graph.mails.every(({ raw }) => received(raw).to.endsWith("@example.com")));
});

test("colleagues talk about a report below a mail of Rond: whoever reported it reads nothing of that", async () => {
  const anna = w.person("anna", ["fixer"]);
  await w.mail();
  const { messageId, text } = received(lastTo(fixer).raw);
  const head = (from: string, to: string) => `\r\n\r\nVan: ${from} <${from}@example.com>\r\nVerzonden: zaterdag 26 december 2026 9:30\r\nAan: ${to} <${to}@example.com>\r\nOnderwerp: RE: [#1] Geen geluid\r\n\r\n`;
  const talk = `${head("fixer", "anna")}He always does that.${head("support", "fixer")}${text}`;
  const theirs = { answers: "<between@example.com>", references: `${messageId} <between@example.com>`, subject: "RE: [#1] Geen geluid" };
  const before = mails().length;
  await w.mail({ ...theirs, from: "anna@example.com", text: `I know.${talk}` });
  // Not even when jan himself has it in his answer: his colleagues said it to him, not to Rond.
  await w.mail({ ...theirs, text: `Het werkt weer.${talk}` });
  await w.mail({ ...theirs, text: talk });
  assert.deepEqual([w.became().slice(1), await w.said()], [["answer #1", "answer #1", "waiting empty #1"], [["note", "anna", "I know."], ["reply", "jan", "Het werkt weer."]]]);
  assert.deepEqual((await w.ticket()).messages.map((m) => m.mail!.cut), [true, true], "the ticket says that there is more in the mail");
  assert.equal(mails().slice(before).some((mail) => mail.to === "jan"), false);
  const last = async () => {
    const { kind, body, mail } = (await w.ticket(1, anna)).messages.at(-1)!;
    return [kind, body.split("\n")[0], body.includes("He always does that."), mail!.cut];
  };
  // By hand it is the same, but when he wrote nothing himself all of it comes along.
  w.person("kees");
  await w.mail({ ...theirs, from: "kees@example.com", text: `Bij mij ook.${talk}` });
  for (const expected of [["note", "Bij mij ook.", false, true], ["note", "Van: fixer <fixer@example.com>", true, undefined]]) {
    await ok(w.admin("POST", `/api/settings/mailbox/mails/${(await w.piles()).check[0]!.id}/add`, { ticketId: 1 }));
    assert.deepEqual(await last(), expected);
  }
  // Who answers Rond itself, put that talk in it for us. The same when nobody knows what he answers.
  for (const answers of [received(lastTo(jan).raw).messageId, undefined]) {
    await w.mail({ answers, subject: "RE: [#1] Geen geluid", text: `Dit kreeg ik:${talk}` });
    assert.deepEqual(await last(), ["reply", "Dit kreeg ik:", true, undefined]);
  }
  // What was quoted is in Rond already: then there is nothing more to see.
  await w.mail({ answers: w.box.items[0]!.fields.internetMessageId, from: "anna@example.com", subject: "RE: Geen geluid", to: [BOX, "jan@example.com"], text: "Kom er aan.\r\n\r\nOp za 26 dec 2026 om 9:00 schreef Jan <jan@example.com>:\r\n\r\n> Er is geen geluid." });
  assert.deepEqual(await last(), ["reply", "Kom er aan.", false, undefined]);
});

test("somebody who has nothing to do with a ticket cannot get in with an answer, with or without an account", async () => {
  await w.mail();
  const { raw } = lastTo(jan);
  w.person("kees");
  const twice = { from: "kees@example.com", messageId: "<kees@example.com>", at: Date.now() };
  for (const mail of [twice, twice, { from: "nobody.knows@example.com" }]) w.box.answer(raw, mail);
  w.box.deliver({ from: "kees@example.com", subject: "[#1] Geen geluid" });
  await w.look();
  assert.deepEqual(w.became().slice(1), Array(4).fill("waiting notInReport #1"), "also the same one twice, as long as nothing became of the first");
  assert.equal(w.count("users WHERE username LIKE 'nobody%'"), 0, "no account for this");
  assert.deepEqual((await w.page()).lastMail, { at: w.box.items.at(-1)!.fields.receivedDateTime, ticketId: null }, "nothing became of it yet");

  // The account of jan is deleted: nobody is the reporter. That is not the same as somebody without an account.
  w.db.prepare("DELETE FROM users WHERE id = ?").run(jan.id);
  w.box.answer(raw, { from: "nobody.knows@example.com" });
  w.box.answer(raw, { from: "kees@example.com" });
  w.box.answer(raw, { from: "fixer@example.com", words: "Still busy with it." });
  await w.look();
  assert.deepEqual(w.became().slice(5), ["waiting notInReport #1", "waiting notInReport #1", "answer #1"]);
});

test("which ticket an answer is for: by the mail that it answers, or by the number with the title", async () => {
  await w.mail();
  await w.mail({ subject: "Geen beeld", text: "Scherm 3 is zwart." });
  const [first, second] = mails().filter((mail) => mail.to === "jan");
  const answers = received(first!.raw).messageId;
  const cases: [Delivery, string][] = [
    [{ answers, parentsIn: "properties", subject: "RE: [#1] Geen geluid" }, "answer #1"],
    [{ answers: "<unknown@example.com>", references: `<unknown@example.com> ${answers}`, subject: "RE: [#1] Geen geluid" }, "answer #1"],
    [{ subject: "RE: [#2] Geen beeld" }, "answer #2"],
    [{ answers: w.box.items[0]!.fields.internetMessageId, subject: "RE: Geen geluid" }, "answer #1"], // their own first mail
    [{ answers, subject: "RE: [#2] Geen beeld" }, "waiting whichReport #1"],
    [{ answers, subject: "Kantine: lamp kapot" }, "ticket #3"], // an old mail to start something new
    [{ subject: "[#2] Factuur van een ander bedrijf" }, "ticket #4"],
    [{ answers: `<${"a".repeat(32)}@example.com>`, subject: "RE: [#9] Iets van vroeger" }, "waiting whichReport"],
    [{ answers: `<${"a".repeat(32)}@example.net>`, subject: "RE: [#9] Van een andere Rond" }, "ticket #5"],
  ];
  for (const [n, [mail, expected]] of cases.entries()) {
    await w.mail({ text: "Nog iets.", ...mail });
    assert.equal(w.became().at(-1), expected, `case ${n}: ${JSON.stringify(mail)}`);
  }
  for (const id of [1, 5]) await ok(w.admin("DELETE", `/api/tickets/${id}`));
  assert.deepEqual((await w.page()).lastMail, { at: w.box.items.at(-1)!.fields.receivedDateTime, ticketId: null });
  await w.mail({ answers, subject: "RE: [#1] Geen geluid" });
  assert.equal(w.became().at(-1), "waiting whichReport", "that ticket is gone");
  assert.ok(second);
});

test("somebody uses the id of a mail of another: answers to that one still find the first report", async () => {
  const { internetMessageId } = (await w.mail()).fields;
  w.person("kees");
  await w.mail({ from: "kees@example.com", subject: "Iets anders", messageId: internetMessageId, ...later(60) });
  assert.deepEqual(w.became(), ["ticket #1", "ticket #2"]);
  await w.mail({ answers: internetMessageId, subject: "RE: Geen geluid", text: "Nog steeds.", ...later(120) });
  assert.deepEqual([w.became().at(-1), await w.said()], ["answer #1", [["reply", "jan", "Nog steeds."]]]);
});

test("an answer to a mail that did not work yet waits until that one is through", async ({ mock }) => {
  const first = w.box.deliver();
  w.box.play(new RegExp(`/messages/${first.id}`), "ErrorInternalServerError");
  w.box.deliver({ ...later(5), from: "fixer@example.com", answers: first.fields.internetMessageId, subject: "RE: Geen geluid", text: "Which one?" });
  await w.look();
  assert.deepEqual(w.became(), ["new", "new"]);
  assert.equal(w.count("mail_in WHERE tries = 0"), 1, "waiting for another one uses up no attempt");
  mock.timers.enable({ apis: ["Date"], now: Date.now() + 61_000 });
  await w.look();
  mock.timers.reset();
  assert.deepEqual([w.became(), await w.said()], [["ticket #1", "answer #1"], [["note", "fixer", "Which one?"]]]);
});

test("a mail did not arrive: a mark at that person until there is another address, or a mail from them", async () => {
  w.db.prepare("UPDATE users SET email = NULL WHERE id = ?").run(jan.id); // of some people Microsoft only gives the user name
  await w.mail();
  const mark = async () => (await ok<{ users: { id: number; mailRefused: boolean }[] }>(w.admin("GET", "/api/users"))).users.find((user) => user.id === jan.id)!.mailRefused;
  const { raw } = lastTo(jan);
  w.box.bounce(raw, { itemClass: null }); // Graph can leave out what kind of mail it is
  await w.look();
  assert.deepEqual([w.became()[1], await mark(), (await w.ticket()).reporterReachable], ["quiet bounce", true, false]);
  await act(fixer, 1, "take");
  await w.sent();
  assert.deepEqual([lastTo(jan).says, await mark()], ["fixer is met je melding bezig", true], "Microsoft takes every mail, so that says nothing");
  const moved = (address: string) => w.db.prepare("UPDATE users SET email = ? WHERE id = ?").run(address, jan.id);
  moved("jan@other.example.com");
  assert.equal(await mark(), false, "that says nothing about another address");
  moved("jan@example.com");
  await w.mail({ headers: unsure });
  await ok(w.admin("POST", `/api/settings/mailbox/mails/${(await w.piles()).check[0]!.id}/ticket`));
  assert.equal(await mark(), true, "nobody knows whether that one was really from him");
  await w.mail({ subject: "Ik ben er weer" });
  assert.equal(await mark(), false);

  // Nobody knows who these were for. And one that is not even of the right form was never ours.
  const gone = raw.replace(/<[0-9a-f]{32}@/g, `<${"b".repeat(32)}@`);
  w.box.bounce(gone);
  w.box.bounce(raw.replace(/<[0-9a-f]{32}@/g, "<spam@"));
  w.box.bounce(raw, { headers: outside, from: "postmaster@example.com" });
  w.box.bounce(raw, { itemClass: "REPORT.IPM.Note.DELAYED" });
  await w.look();
  assert.deepEqual(w.became().slice(4), ["waiting bounce", "quiet automatic", "quiet automatic", "quiet automatic"]);
  assert.equal(await mark(), false);
  w.t.p.sso.saveConfig({ allowedDomains: ["example.com", "example.onmicrosoft.com"] });
  await refused(w.admin("POST", `/api/settings/mailbox/mails/${(await w.piles()).check[0]!.id}/ticket`), 400, "person_needed");
  assert.equal(w.count("users WHERE username LIKE 'microsoft%'"), 0, "a program gets no account");
});

test("too many within an hour: the rest waits, and an administrator can take it in all the same", async () => {
  w.db.exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 20) INSERT INTO tickets (title, body, category_id, reporter_id, created_at) SELECT 'Old', 'x', 1, ${jan.id}, strftime('%FT%H:%M:%fZ', 'now') FROM n`);
  await w.mail({ text: "Nummer 21", files: [{ name: "a.pdf", bytes: Buffer.from("a") }] });
  assert.deepEqual([w.became(), files(), w.count("attachments")], [["waiting tooMany"], [], 0]);
  const [mail] = (await w.piles()).check;
  assert.equal(mail!.text, "Nummer 21");
  await ok(w.admin("POST", `/api/settings/mailbox/mails/${mail!.id}/ticket`));
  await w.sent();
  assert.deepEqual([w.became(), (await w.ticket(21)).files.length, lastTo(jan).says], [["ticket #21"], 1, "We hebben je mail"]);
  // And of answers.
  w.db.exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 60) INSERT INTO ticket_messages (ticket_id, author_id, kind, internal, body, created_at) SELECT 1, ${jan.id}, 'reply', 0, 'x', strftime('%FT%H:%M:%fZ', 'now') FROM n`);
  w.box.answer(lastTo(jan).raw, { words: "Nummer 61" });
  await w.look();
  assert.equal(w.became()[1], "waiting tooMany #21");
  const [answer] = (await w.piles()).check;
  assert.match(answer!.text!, /^Nummer 61\r?\n[^]*Van: Support/, "all of it, so nobody has to guess what Rond left out");
  await ok(w.admin("POST", `/api/settings/mailbox/mails/${answer!.id}/add`, { ticketId: 21 }));
  assert.deepEqual([w.became()[1], await w.said(21)], ["answer #21", [["reply", "jan", "Nummer 61"]]]);
});

test("one that always goes wrong gets four attempts, leaves nothing behind and is in nobody's way", async ({ mock }) => {
  mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const wait = async (minutes: number) => {
    mock.timers.setTime(Date.now() + minutes * 60_000);
    await w.look();
  };
  // Its files are on the disk already when the ticket fails.
  w.db.exec("CREATE TRIGGER broken BEFORE INSERT ON tickets WHEN NEW.title = 'Kapot' BEGIN SELECT RAISE(ABORT, 'broken'); END");
  w.box.deliver({ subject: "Kapot", files: [{ name: "a.pdf", bytes: Buffer.from("a") }] });
  await w.mail({ ...later(5), subject: "Goed" });
  assert.deepEqual([w.became(), files(), w.count("attachments")], [["new", "ticket #1"], [], 0]);
  const tries = () => (w.db.prepare("SELECT tries FROM mail_in ORDER BY received_at LIMIT 1").get() as { tries: number }).tries;
  const seen = [tries()];
  for (const minutes of [0.5, 0.6, 4, 1.1, 14, 1.1]) {
    await wait(minutes);
    seen.push(tries());
  }
  assert.deepEqual([seen, w.became()[0]], [[1, 1, 2, 2, 3, 3, 4], "waiting unreadable"]);
  assert.deepEqual([w.count("tickets"), files(), w.count("attachments")], [1, [], 0]);
});

test("the log says which mail and what Microsoft said, and never a word out of a mail", async ({ mock }) => {
  const lines: unknown[] = [];
  mock.method(w.t.p.ctx.log, "warn", (...line: unknown[]) => void lines.push(line));
  w.box.play(/\/messages\/[^/]+\?/, "ErrorInternalServerError");
  await w.mail({ subject: "Very secret" });
  assert.match(JSON.stringify(lines), /^\[\[\{"mail":1,"attempt":1,"error":"HTTP 500, ErrorInternalServerError, request-id [\w-]+"\},"a mail did not work"\]\]$/);
  mock.method(TicketWork.prototype, "create", () => {
    throw new TypeError("Very secret");
  }, { times: 1 });
  await w.mail({ subject: "Very secret" });
  assert.match(JSON.stringify(lines[1]), /"mail":\d,"attempt":1,"error":"TypeError at /);
  assert.doesNotMatch(JSON.stringify(lines), /secret|jan@/i);
});

test("a file that Microsoft does not give comes later, and after the last attempt the ticket comes without it", async ({ mock }) => {
  mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const bytes = Buffer.from("a");
  w.box.deliver({ subject: "Later", files: [{ name: "a.pdf", bytes, fails: ["ErrorInternalServerError"] }] });
  w.box.deliver({ subject: "Nooit", files: [{ name: "b.pdf", bytes, fails: Array(9).fill("ErrorInternalServerError") }, { name: "c.pdf", bytes }] });
  for (const minutes of [0, 1.1, 5.1, 15.1]) {
    mock.timers.setTime(Date.now() + minutes * 60_000);
    await w.look();
  }
  const [later, never] = [await w.ticket(1), await w.ticket(2)];
  assert.deepEqual([later.title, later.files.map((f) => f.name), later.mail!.leftOut], ["Later", ["a.pdf"], undefined]);
  assert.deepEqual([never.title, never.files.map((f) => f.name), never.mail!.leftOut], ["Nooit", ["c.pdf"], [{ name: "b.pdf", why: "failed" }]]);
});

test("a mail that is gone, and comes back", async () => {
  const item = w.box.deliver();
  w.box.play(/\/messages\/[^/]+\?/, "ErrorItemNotFound");
  await w.look();
  assert.deepEqual(w.became(), ["gone"]);
  assert.equal(w.count("mail_in WHERE sender IS NULL AND subject IS NULL"), 1, "nobody needs those words any more");
  w.db.exec("UPDATE mail_in SET tries = 4"); // as if it was the last attempt
  await w.look();
  assert.deepEqual([w.became(), item.folder], [["ticket #1"], "inbox"]);
});

test("Rond stops at any moment: after the next start there is one ticket, one confirmation and no file too many", async () => {
  const pdf = { name: "a.pdf", bytes: Buffer.from("a") };
  w.box.deliver({ files: [pdf] });
  // It gets as far as the files, and then the plug is pulled out.
  w.db.exec("CREATE TRIGGER broken BEFORE UPDATE ON mail_in WHEN NEW.state = 'ticket' BEGIN SELECT RAISE(ABORT, 'broken'); END");
  await w.look();
  assert.deepEqual([w.became(), w.count("tickets"), w.count("mail_outbox"), w.graph.mails.length, files()], [["new"], 0, 0, 0, []]);
  // And once more while it puts a file away.
  w.db.exec("DROP TRIGGER broken; CREATE TRIGGER broken BEFORE INSERT ON attachments BEGIN SELECT RAISE(ABORT, 'broken'); END; UPDATE mail_in SET next_try_at = NULL");
  await w.look();
  assert.deepEqual([w.became(), files()], [["new"], []]);
  w.db.exec("DROP TRIGGER broken; UPDATE mail_in SET next_try_at = NULL");
  await w.look();
  assert.deepEqual([w.became(), (await w.ticket()).files.length, mails().map((mail) => mail.to), files().length], [["ticket #1"], 1, ["jan", "fixer"], 1]);
});

test("by hand: a mail that waits becomes a ticket of the sender, or of whoever the administrator picks", async () => {
  const waits = async () => (await w.piles()).check[0]!;
  w.db.prepare("UPDATE users SET roles = ? WHERE id = ?").run('["admin","fixer"]', w.admin.id); // he normally hears it when there is something new
  await w.mail({ headers: unsure, text: "De lamp is kapot.", files: [{ name: "a.pdf", bytes: Buffer.from("a") }] });
  const { ticketId } = await ok<{ ticketId: number }>(w.admin("POST", `/api/settings/mailbox/mails/${(await waits()).id}/ticket`));
  await w.sent();
  const ticket = await w.ticket(ticketId);
  assert.deepEqual([ticket.reporter, ticket.body, ticket.files.length, ticket.mail!.takenInBy], [jan.person, "De lamp is kapot.", 1, w.admin.person]);
  assert.equal("takenInBy" in (await w.ticket(ticketId, jan)).mail!, false, "how that went is only for colleagues");
  assert.deepEqual([lastTo(jan).says, /^In-Reply-To:/im.test(lastTo(jan).raw), /^Auto-Submitted: auto-generated\r$/m.test(lastTo(jan).raw)], ["alex heeft een melding voor je gemaakt", false, true]);
  assert.ok(!mails().some((mail) => mail.to === "alex"), "who did it needs no mail about it");

  // A new colleague without an account: he mailed himself, so this is an answer to his mail.
  w.db.prepare("UPDATE users SET external_id = 'x', email = 'other@example.com' WHERE id = ?").run(fixer.id);
  await w.mail({ from: "new@example.com", name: "New", messageId: "<new@example.com>" });
  assert.equal((await waits()).reason, "unknown");
  await refused(w.admin("POST", `/api/settings/mailbox/mails/${(await waits()).id}/ticket`), 400, "person_needed");
  w.db.prepare("UPDATE users SET external_id = NULL WHERE id = ?").run(fixer.id);
  await ok(w.admin("POST", `/api/settings/mailbox/mails/${(await waits()).id}/ticket`));
  await w.sent();
  assert.match(mails().findLast((mail) => mail.to === "new")!.raw, /^In-Reply-To: <new@example\.com>\r$/m);

  // From outside: only for somebody that the administrator picks.
  await w.mail({ ...outsider, text: "Uw factuur" });
  const [bill] = (await w.piles()).other;
  await refused(w.admin("POST", `/api/settings/mailbox/mails/${bill!.id}/ticket`), 400, "person_needed");
  await refused(w.admin("POST", `/api/settings/mailbox/mails/${bill!.id}/ticket`, { personId: 999 }), 400, "person_needed");
  const own = await ok<{ ticketId: number }>(w.admin("POST", `/api/settings/mailbox/mails/${bill!.id}/ticket`, { personId: jan.id }));
  assert.deepEqual([(await w.ticket(own.ticketId)).body, (await w.ticket(own.ticketId)).mail!.takenInBy], ["Uw factuur", w.admin.person]);
  assert.ok(w.graph.mails.every(({ raw }) => received(raw).to.endsWith("@example.com")), "nobody outside ever gets a mail");

  // It was not for us, but it is certain that jan sent it, also when the administrator picks him.
  await w.mail({ to: ["studio@example.com"] });
  const his = await ok<{ ticketId: number }>(w.admin("POST", `/api/settings/mailbox/mails/${(await waits()).id}/ticket`, { personId: jan.id }));
  assert.equal((await w.ticket(his.ticketId)).mail!.takenInBy, undefined);
  // His name is on these, and nobody checked that he sent them.
  w.box.deliver({ headers: (post) => outside(post, forged) });
  w.box.deliver({ headers: (post) => [...inside(post), { name: "List-Id", value: "<news.example.com>" }] });
  w.box.bounce(lastTo(jan).raw.replace(/<[0-9a-f]{32}@/g, `<${"b".repeat(32)}@`), { from: "jan@example.com" });
  await w.look();
  const { check, other } = await w.piles();
  assert.deepEqual([...check, ...other].map((mail) => mail.reason).sort(), ["automatic", "bounce", "outside"]);
  for (const mail of [...check, ...other]) {
    const { ticketId } = await ok<{ ticketId: number }>(w.admin("POST", `/api/settings/mailbox/mails/${mail.id}/ticket`));
    assert.deepEqual((await w.ticket(ticketId)).mail!.takenInBy, w.admin.person, mail.reason);
  }
});

test("by hand: added to a ticket, as a reply of who reported it or else as a note", async () => {
  await w.mail();
  await act(fixer, 1, "take");
  const waiting = (reason: string) => (mail: Piled) => mail.reason === reason;
  await w.mail({ headers: unsure, subject: "Nog iets", text: "Het is ook in studio 3." });
  const add = async (reason: string, body: object) => ok(w.admin("POST", `/api/settings/mailbox/mails/${(await w.piles()).check.find(waiting(reason))!.id}/add`, body));
  const { id } = (await w.piles()).check[0]!;
  await refused(w.admin("POST", `/api/settings/mailbox/mails/${id}/add`, { ticketId: 99 }), 404, "ticket_unknown");
  assert.deepEqual(await add("unsure", { ticketId: 1 }), { ticketId: 1, note: false });
  w.box.answer(mails()[0]!.raw, { from: "kees@example.com", name: "Kees", words: "Bij mij ook." }); // nobody knows kees yet
  await w.look();
  await add("notInReport", { ticketId: 1 });
  // Typed between our lines: no new words were found, so an administrator sees all of it, and jan does not.
  const quoted = received(mails()[0]!.raw).text.split("\r\n");
  await w.mail({ answers: received(mails()[0]!.raw).messageId, subject: "RE: [#1] Geen geluid", text: [quoted[0], ...quoted.slice(1, 4), "Ja, die.", ...quoted.slice(4)].join("\r\n") });
  assert.equal(w.became().at(-1), "waiting empty #1");
  assert.deepEqual(await add("empty", { ticketId: 1 }), { ticketId: 1, note: true });
  const said = await w.said();
  // The ticket does not say "Nog iets" anywhere else. It does say what kees answers to.
  assert.deepEqual(said.slice(0, 2), [["reply", "jan", "Nog iets\n\nHet is ook in studio 3."], ["note", "Kees", "Bij mij ook."]]);
  assert.deepEqual([said[2]![0], /Ja, die\./.test(said[2]![2]!)], ["note", true]);
  // Only a photo: then the quote below it is nothing that anybody has to see.
  w.box.answer(mails()[0]!.raw, { headers: unsure, words: "", files: [{ name: "a.png", contentType: "image/png", bytes: png() }] });
  await w.look();
  await add("unsure", { ticketId: 1 });
  assert.deepEqual((await w.said()).at(-1), ["reply", "jan", "(alleen een afbeelding)"]);
  assert.deepEqual((await w.ticket()).messages.filter((m) => m.mail).map((m) => m.mail!.takenInBy?.name), ["alex", undefined, undefined, "alex"]);
});

test("by hand: the mail was deleted, two administrators press at once, or nothing needs to happen", async () => {
  const press = (id: number, action: string, body?: object) => w.admin("POST", `/api/settings/mailbox/mails/${id}/${action}`, body);
  const gone = await w.mail({ headers: unsure, text: "Weg", files: [{ name: "a.pdf", bytes: Buffer.from("a") }] });
  const never = await w.mail({ ...outsider });
  w.box.remove(gone);
  w.box.remove(never);
  const { check, other } = await w.piles();
  await refused(press(check[0]!.id, "again"), 404, "mail_gone");
  await refused(press(other[0]!.id, "ticket", { personId: jan.id }), 404, "mail_gone");
  await ok(press(check[0]!.id, "ticket"));
  assert.deepEqual([(await w.ticket()).body, (await w.ticket()).files], ["Weg", []], "with the words that Rond has");

  await w.mail({ headers: unsure, files: [{ name: "a.pdf", bytes: Buffer.from("a") }] });
  const { id } = (await w.piles()).check[0]!;
  const both = await Promise.all([press(id, "ticket"), press(id, "ticket"), press(id, "add", { ticketId: 1 })]);
  assert.deepEqual(both.map((res) => res.status).sort(), [200, 409, 409]);
  assert.deepEqual(both.filter((res) => res.status === 409).map((res) => res.body.error), ["mail_done", "mail_done"]);
  assert.equal(w.count("tickets") + w.count("ticket_messages"), 2);
  assert.deepEqual([files().length, w.count("attachments")], [1, 1]);
  w.box.asked = [];
  await refused(press(id, "again"), 409, "mail_done");
  await refused(press(999, "ticket"), 404, "not_found");
  assert.deepEqual(w.box.asked, []);

  await w.mail({ headers: unsure });
  const [mine] = (await w.piles()).check;
  assert.deepEqual(await ok(w.admin("POST", "/api/settings/mailbox/mails/done", { ids: [mine!.id, other[0]!.id, id, 999] })), { check: [], other: [] });
  assert.deepEqual(w.became(), ["ticket #1", "quiet notNeeded", "ticket #2", "quiet notNeeded"]);
  assert.equal(w.count("mail_in WHERE state = 'quiet' AND (sender IS NOT NULL OR subject IS NOT NULL OR text IS NOT NULL OR detail IS NOT NULL)"), 0);
});

test("by hand: somebody else was first while Microsoft gave the mail", async ({ mock }) => {
  const { graph } = w.t.p.mail;
  const read = graph.read.bind(graph);
  const meanwhile = (what: () => Promise<unknown>) =>
    mock.method(graph, "read", async (...how: Parameters<typeof read>) => {
      await what();
      return read(...how);
    }, { times: 1 });
  await w.mail();
  await w.mail({ from: "new@example.com", headers: unsure });
  const { id } = (await w.piles()).check[0]!;
  meanwhile(() => ok(w.admin("DELETE", "/api/tickets/1")));
  await refused(w.admin("POST", `/api/settings/mailbox/mails/${id}/add`, { ticketId: 1 }), 404, "ticket_unknown");
  meanwhile(() => ok(w.admin("POST", "/api/settings/mailbox/mails/done", { ids: [id] })));
  await refused(w.admin("POST", `/api/settings/mailbox/mails/${id}/ticket`), 409, "mail_done");
  assert.equal(w.count("users WHERE username = 'new@example.com'"), 0, "no account for nothing");
});

test("Rond cannot fetch it: that is said, and it stays where it is", async () => {
  await w.mail({ headers: unsure });
  const { id } = (await w.piles()).check[0]!;
  for (const [how, code] of [["ErrorInternalServerError", "mailbox_unreachable"], ["line", "mailbox_unreachable"], ["ErrorAccessDenied", "mailbox_denied"]] as const) {
    w.box.play(/\/messages\/[^/]+\?/, how, 2);
    await refused(w.admin("POST", `/api/settings/mailbox/mails/${id}/ticket`), 502, code);
    w.box.plays = [];
  }
  assert.deepEqual(w.became(), ["waiting unsure"]);
});

test("another address of the mailbox: what waited because it was not for us is looked at again", async () => {
  await w.mail({ to: ["studio@example.com"], text: "Voor de studio" });
  await w.mail({ to: ["kantine@example.com"], text: "Voor de kantine" });
  await w.mail({ headers: null });
  assert.deepEqual(w.became(), ["waiting notForUs", "waiting notForUs", "waiting unsure"]);
  w.db.exec("UPDATE mail_in SET tries = 4"); // as if it only worked at the last attempt
  w.db.exec("UPDATE settings SET value = json_set(value, '$.news', json('false')) WHERE key = 'mailInState'"); // and somebody heard that these wait
  const page = await ok<{ own: string[] }>(w.admin("PATCH", "/api/settings/mailbox", { own: ["Studio@example.com", "studio@example.com", BOX] }));
  assert.deepEqual(page.own, ["studio@example.com"]);
  await w.look();
  assert.deepEqual(w.became(), ["ticket #1", "waiting notForUs", "waiting unsure"]);
  assert.equal((await w.piles()).check[1]!.text, "Voor de kantine");
  assert.equal(w.t.p.ctx.settings.get("mailInState", { news: true }).news, false, "that one waited already");

  // Meanwhile somebody deleted that one: it waits again, with the words that Rond has. And so it does when reading goes off first.
  const own = (address: string) => ok(w.admin("PATCH", "/api/settings/mailbox", { own: [address] }));
  w.box.remove(w.box.items[1]!);
  await own("kantine@example.com");
  await w.look();
  assert.deepEqual([w.became()[1], (await w.piles()).check[1]!.text], ["waiting notForUs", "Voor de kantine"]);
  w.box.play(/\/messages\?/, [503], 2);
  await own("kantine@example.com");
  await w.look();
  assert.deepEqual(w.became().slice(1), ["new notForUs", "waiting unsure"]);
  await ok(w.admin("POST", "/api/settings/mailbox/off"));
  assert.equal(w.became()[1], "waiting notForUs");
  await own("studio@example.com");
  assert.equal(w.became()[1], "waiting notForUs", "nobody would look at it while it is off");
});

test("two mails that each say that they answer the other do not wait for each other for ever", async ({ mock }) => {
  const [one, two] = ["<one@example.com>", "<two@example.com>"];
  for (const mail of [{ messageId: one, answers: two }, { messageId: two, answers: one, ...later(5) }]) w.box.play(new RegExp(w.box.deliver({ subject: "RE: Geen geluid", ...mail }).id), "ErrorInternalServerError");
  await w.look();
  assert.deepEqual(w.became(), ["new", "new"]);
  mock.timers.enable({ apis: ["Date"], now: Date.now() + 61_000 });
  await w.look();
  assert.deepEqual(w.became(), ["ticket #1", "answer #1"]);
});

test("once more: after somebody changed the domains of the sign-in, a colleague of the other one gets in", async () => {
  await w.mail({ from: "piet@example.org", headers: inside });
  await w.mail({ from: "piet@example.org", headers: inside, to: ["studio@example.com"] });
  const { other } = await w.piles();
  const again = async () => {
    for (const { id } of other) await ok(w.admin("POST", `/api/settings/mailbox/mails/${id}/again`));
  };
  await again();
  assert.deepEqual(w.became(), ["quiet outside", "quiet outside"]);
  w.t.p.sso.saveConfig({ allowedDomains: ["example.com", "example.org"] });
  await again();
  assert.deepEqual(w.became(), ["ticket #1", "waiting notForUs"]);
  await w.look();
  assert.ok(w.graph.mails.every(({ raw }) => received(raw).to !== "alerts@example.com"), "whoever pressed it knows that it waits");
});

test("words of who knows who: plain text everywhere, never a name on the disk or a line of its own", async () => {
  const nasty = `<img src=x onerror=alert(1)>\u202E\r\nBcc: all@example.com`;
  await w.mail({ from: "new@example.com", name: nasty, subject: nasty, text: `${nasty}\u0000`, files: [{ name: "\u200B../../.htaccess", bytes: Buffer.from("a") }, { name: "../../x.png", contentType: "image/png", bytes: png() }] });
  const { title, reporter, body, attachments } = await w.ticket();
  assert.deepEqual([title, reporter!.name], ["<img src=x onerror=alert(1)> Bcc: all@example.com", "<img src=x onerror=alert(1)> Bcc: all@example.com"]);
  assert.equal(body, "<img src=x onerror=alert(1)>\nBcc: all@example.com");
  assert.equal(attachments[0]!.name, "x.png");
  assert.ok(files().every((name) => /^[0-9a-f]{32}$/.test(name)));
  for (const { raw } of w.graph.mails) assert.doesNotMatch(raw.split("\r\n\r\n")[0]!, /^Bcc:/m);
  assert.match(lastTo(fixer).raw, /&#60;img src=3Dx/);
  await w.mail({ headers: null, name: nasty + "x".repeat(300), subject: nasty + "x".repeat(2000) });
  const { sender, subject } = (await w.piles()).check[0]!;
  const start = "<img src=x onerror=alert(1)> Bcc: all@example.comxxx";
  assert.deepEqual([sender.name!.slice(0, start.length), sender.name!.length, subject.slice(0, start.length), subject.length], [start, 200, start, 1000]);
});

test("what 0.2.0 wrote in the database keeps working", async () => {
  assert.ok(existsSync(join(w.t.root, "data")));
  const id = await report(jan, { attachmentIds: [await upload(jan)] });
  const ticket = await w.ticket(id);
  assert.deepEqual([ticket.mail, ticket.files, ticket.attachments.length], [undefined, [], 1]);
  assert.equal(MIGRATIONS.length, 3);
});

/** The mails of Rond, now that people can answer them: who reads the answer, and that nothing changes while nobody reads the mailbox. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { renderMail, type MailKind } from "../server/mail/render.ts";
import en from "../server/mail/texts/en.json";
import nl from "../server/mail/texts/nl.json";
import { ok, report, somebody, startRond, type Somebody } from "./helpers.ts";
import { BOX } from "./mailbox-world.ts";

type Who = "jan" | "fixer" | "lead";
/** For every kind of mail: to whom, who has the report and what it is about. And who reads an answer to it: null is the reporter himself. */
interface Situation {
  to: Who;
  has: Who | null;
  done?: boolean;
  by?: Who;
  body?: string;
  note?: boolean;
  event?: object;
  mail?: object;
  answer: "reply" | "note" | null;
}
const EVERY: Record<MailKind, Situation> = {
  new: { to: "fixer", has: null, answer: "reply" },
  moved: { to: "fixer", has: null, by: "lead", event: { type: "category", categoryId: 2 }, answer: "note" },
  returned: { to: "fixer", has: null, by: "lead", event: { type: "released" }, answer: "note" },
  assigned: { to: "fixer", has: "fixer", by: "lead", event: { type: "assigned" }, answer: "note" },
  help: { to: "fixer", has: "lead", by: "lead", body: "Can you?", note: true, answer: "note" },
  passedOn: { to: "fixer", has: "lead", by: "lead", event: { type: "assigned" }, answer: "note" },
  takenOver: { to: "fixer", has: "lead", by: "lead", event: { type: "taken" }, answer: "note" },
  madeFree: { to: "fixer", has: null, by: "lead", event: { type: "released" }, answer: "note" },
  closedByColleague: { to: "fixer", has: "fixer", done: true, by: "lead", event: { type: "closed" }, answer: "note" },
  note: { to: "fixer", has: "fixer", by: "lead", body: "He always forgets the switch.", note: true, answer: "note" },
  answer: { to: "fixer", has: "fixer", by: "jan", body: "The red one.", answer: "reply" },
  reopened: { to: "fixer", has: "fixer", by: "jan", body: "It is back.", answer: "reply" },
  closedByReporter: { to: "fixer", has: "fixer", done: true, by: "jan", event: { type: "closed" }, answer: "reply" },
  taken: { to: "jan", has: "fixer", by: "fixer", event: { type: "taken" }, answer: null },
  reply: { to: "jan", has: "fixer", by: "fixer", body: "We are on it.\n\nMore tomorrow.", answer: null },
  question: { to: "jan", has: "fixer", by: "fixer", body: "Which cable?", answer: null },
  closed: { to: "jan", has: "fixer", done: true, by: "fixer", body: "New cable.", answer: null },
  received: { to: "jan", has: null, mail: { at: "2026-12-26T12:00:00Z" }, answer: null },
  takenIn: { to: "jan", has: null, mail: { at: "2026-12-26T12:00:00Z", takenInBy: "lead" }, answer: null },
};
const AT = "2026-12-26T12:00:00.000Z";
const kinds = Object.entries(EVERY) as [MailKind, Situation][];

/** Makes the mail of every kind, in both languages. */
async function everyMail(mailbox: { address: string; reads: boolean }, use: (kind: MailKind, language: "en" | "nl", mail: NonNullable<ReturnType<typeof renderMail>>) => void) {
  const t = await startRond();
  const { db } = t.p.ctx;
  const id = { jan: somebody(t, "jan").id, fixer: somebody(t, "fixer", ["fixer"]).id, lead: somebody(t, "lead", ["lead"]).id };
  const who = (name: Who | null | undefined) => (name ? id[name] : null);
  for (const [kind, { to, has, done, by, body, note, event, mail }] of kinds) {
    const inMail = mail && JSON.stringify({ ...mail, ...("takenInBy" in mail && { takenInBy: id.lead }) });
    const ticketId = Number(
      db
        .prepare("INSERT INTO tickets (created_at, closed_at, title, body, category_id, status, reporter_id, assignee_id, mail) VALUES (?, ?, 'No sound', 'Nothing on microphone 2.', 1, ?, ?, ?, ?)")
        .run(AT, done ? AT : null, done ? "done" : has ? "busy" : "new", id.jan, who(has), inMail ?? null).lastInsertRowid,
    );
    if (kind === "help") db.prepare("INSERT INTO ticket_helpers (ticket_id, user_id) VALUES (?, ?)").run(ticketId, id.fixer);
    const message = db.prepare("INSERT INTO ticket_messages (created_at, ticket_id, kind, author_id, body, internal, event) VALUES (?, ?, ?, ?, ?, ?, ?)");
    const messageId = by ? Number(message.run(AT, ticketId, event ? "event" : note ? "note" : "reply", who(by), body ?? "", Number(!!note), event ? JSON.stringify({ ...event, personId: id.lead }) : null).lastInsertRowid) : null;
    for (const language of ["en", "nl"] as const) {
      db.prepare("UPDATE users SET language = ?").run(language);
      const made = renderMail(db, kind, { userId: id[to], ticketId, messageId }, "https://rond.example.com", mailbox);
      assert.ok(made, kind);
      made.message.subject = made.message.subject.replace(`#${ticketId}]`, "#1]");
      for (const part of ["text", "html"] as const) made.message[part] = made.message[part].replaceAll(`/tickets/${ticketId}`, "/tickets/1");
      use(kind, language, made);
    }
  }
  await t.stop();
}

/** The first characters of the SHA-256 of subject, text and HTML, as version 0.2.0 made them. Another text on purpose: another value here. */
const BEFORE: Partial<Record<MailKind, [en: string, nl: string]>> = {
  new: ["ddd4aa65cc5c", "167896f9f8b2"],
  moved: ["49e981481147", "4e3cf6a768f7"],
  returned: ["bae7d96c4da6", "26ed9c0993b1"],
  assigned: ["de87c6e8cb79", "a95bd82aae33"],
  help: ["5303354b4443", "ab9ebdfefbee"],
  passedOn: ["04bd17cc4115", "ba0e19e4a912"],
  takenOver: ["b66a97f2d2be", "49efd7118db9"],
  madeFree: ["a401ed64096d", "af7e870adb43"],
  closedByColleague: ["502bc4d1a6c6", "e20e51703820"],
  note: ["e2dd25062ef0", "cd96b457135b"],
  answer: ["8cb063b52809", "e9d26d063104"],
  reopened: ["62a1b62c07cf", "9b78031738de"],
  closedByReporter: ["53e0f19c636e", "d570148b86f9"],
  taken: ["b72923c1ffaa", "205f9bcf72c6"],
  reply: ["643c1d19035b", "473f01e256c9"],
  question: ["afb69c55998f", "7485063efe49"],
  closed: ["21ed14ea7b1f", "4d6cc0e64897"],
};
test("while nobody reads the mailbox, every mail is as it was in 0.2.0, letter by letter", async () => {
  await everyMail({ address: "", reads: false }, (kind, language, { message }) => {
    const { subject, text, html, to: _, date: __, ...more } = message;
    assert.deepEqual(more, {}, "nothing else goes along");
    // These are new. They can still go out when somebody turned it off in the meantime.
    if (kind === "received" || kind === "takenIn") assert.ok(!text.includes({ en, nl }[language].addMore), kind);
    else assert.equal(createHash("sha256").update(JSON.stringify([subject, text, html])).digest("hex").slice(0, 12), BEFORE[kind]?.[language === "en" ? 0 : 1], `${kind}, ${language}`);
  });
});

/** The line on top. People have these in their mailbox, so what they say about who reads an answer can never change. */
const LINES = {
  en: { null: "-- Rond: type your reply above this line. --", reply: "-- Rond: type your reply above this line. The reporter will get it. --", note: "-- Rond: type your reply above this line. Only fixers will read it. --" },
  nl: { null: "-- Rond: typ je antwoord boven deze regel. --", reply: "-- Rond: typ je antwoord boven deze regel. De melder krijgt het. --", note: "-- Rond: typ je antwoord boven deze regel. Alleen Rondmakers lezen het. --" },
};
test("while Rond reads the mailbox, every mail says that you can answer it, and who will read that", async () => {
  const texts = { en, nl };
  await everyMail({ address: BOX, reads: true }, (kind, language, { message: { text, html, replyTo }, answer }) => {
    assert.equal(answer, EVERY[kind].answer, kind);
    const line = LINES[language][`${answer}`];
    assert.equal(text.split("\n")[0], line, kind);
    // Exchange makes the text of an answer out of the HTML. So it has to be in there too, above the first word of the mail.
    const parts = [">Rond", "</head>", "</div>", `>${line}<`, "<h1", "</h1>"].map((part) => html.lastIndexOf(part));
    assert.deepEqual(parts.slice(1), parts.slice(1).toSorted((a, b) => a - b), kind);
    // From which address, because that is how Rond knows who it is. And what happens when a colleague adds somebody.
    const { youCanAnswer, withOthers, takeInRond, closedText, footer } = texts[language];
    const said = [youCanAnswer.replace("{{address}}", `${EVERY[kind].to}@example.com`), withOthers, footer].map((one) => text.includes(` ${one}`));
    assert.deepEqual(said, [kind !== "closed", answer === "reply", false], kind);
    assert.equal(text.includes(`? ${takeInRond}\n`), ["new", "moved", "returned"].includes(kind), "nobody takes it by answering");
    assert.equal(replyTo, BOX);
    if (kind === "closed") assert.ok(text.includes(closedText.replace("{{actor}}", "fixer").replace("{{mailbox}}", BOX)), "an answer does not open it again");
  });
});

test("the words of a note are not in the line that an inbox shows: some programs put that in the text of an answer", async () => {
  const preview = (html: string) => /<div style="display:none[^>]*>(.*?)&#847;/s.exec(html)![1]!;
  await everyMail({ address: BOX, reads: true }, (kind, language, { message: { text, html } }) => {
    const { body, note } = EVERY[kind];
    if (body) assert.deepEqual([text.includes(`> ${body.split("\n")[0]}`), preview(html).includes(body.split("\n")[0]!)], [true, !note], `${kind}, ${language}`);
  });
});

test("a long report: a mail has the beginning of it, without half an emoji at the end", async () => {
  const t = await startRond();
  const fixer = somebody(t, "fixer", ["fixer"]);
  const id = await report(somebody(t, "jan"), { body: `x${"🎤".repeat(4000)}` });
  const { text, html } = renderMail(t.p.ctx.db, "new", { userId: fixer.id, ticketId: id, messageId: null }, null, { address: BOX, reads: true })!.message;
  assert.ok(text.length < 6000 && text.includes(en.rest));
  for (const part of [text, html!]) assert.ok(Buffer.from(part).toString() === part);
  await t.stop();
});

test("whoever reported it can be a colleague too: what he answers to a note stays a note, and a colleague can open it again for him", async () => {
  const t = await startRond();
  const [anna, bert] = [somebody(t, "anna", ["fixer"]), somebody(t, "bert", ["fixer"])];
  const id = await report(anna);
  await ok(bert("POST", `/api/tickets/${id}/take`));
  const note = (await ok(bert("POST", `/api/tickets/${id}/messages`, { body: "Between us", note: true }))).messages.at(-1)!.id;
  await ok(bert("POST", `/api/tickets/${id}/close`));
  const again = (await ok(bert("POST", `/api/tickets/${id}/reopen`, { body: "It is back" }))).messages.at(-1)!.id;
  const answer = (kind: MailKind, who: Somebody, messageId: number) => renderMail(t.p.ctx.db, kind, { userId: who.id, ticketId: id, messageId }, null, { address: BOX, reads: true })!.answer;
  assert.deepEqual([answer("note", anna, note), answer("reply", anna, again), answer("reopened", bert, again)], ["note", null, "note"]);
  await t.stop();
});

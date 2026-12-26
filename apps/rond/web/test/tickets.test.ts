import assert from "node:assert/strict";
import { test } from "node:test";
import type { Message, Person, Status, Ticket, TicketSummary } from "../contract";
import { EMPTY, HELP, formFor, hasArrived, hasFailed, isAsked, isIn, type Draft, type Step } from "../tickets/answer";
import { sentenceOf } from "../tickets/events";
import { splitLinks } from "../tickets/links";
import { arrivals, joinPages, matching } from "../tickets/list";
import { everyoneIn, firstName, peopleIn, shortNames } from "../tickets/names";

const names = (...list: string[]) => [...shortNames(list.map((name, id): Person => ({ id, name }))).values()];

test("a first name is enough, whatever way the name is written", () => {
  assert.equal(firstName("Sanne Bakker"), "Sanne");
  assert.equal(firstName("Jansen, Jan"), "Jan");
  assert.equal(firstName("noor@example.com"), "noor");
  assert.equal(firstName("  Ton "), "Ton");
});

test("people with the same first name can be told apart", () => {
  assert.deepEqual(names("Sanne Bakker", "Jan Visser", "Jan de Boer"), ["Sanne", "Jan V.", "Jan B."]);
  assert.deepEqual(names("Jan de Vries", "Jan Visser"), ["Jan de Vries", "Jan Visser"]);
  assert.deepEqual(names("Jan", "Jan"), ["Jan", "Jan"]);
});

const ticket = (id: number, patch: Partial<TicketSummary> = {}) => ({ id, urgent: false, assignee: null, helpers: [], ...patch }) as unknown as TicketSummary;
const me = { id: 1, name: "Me" };
const other = { id: 2, name: "Other" };
const list = [ticket(10), ticket(11, { assignee: me }), ticket(12, { assignee: other, helpers: [me] }), ticket(13, { assignee: other, urgent: true })];
const ids = (tickets: TicketSummary[]) => tickets.map((t) => t.id);

test("the filters", () => {
  assert.deepEqual(ids(matching(list, "all", 1)), [10, 11, 12, 13]);
  assert.deepEqual(ids(matching(list, "free", 1)), [10]);
  assert.deepEqual(ids(matching(list, "mine", 1)), [11, 12], "mine is also what I help with");
  assert.deepEqual(ids(matching(list, "urgent", 1)), [13]);
});

test("only what was not there before is new, and nothing is on the first look", () => {
  assert.deepEqual(arrivals(null, list), []);
  assert.deepEqual(arrivals(new Set([10, 11, 99]), list).map((t) => t.id), [12, 13]);
});

test("somebody who is on two tickets is one person, not two with the same name", () => {
  const jan = { id: 1, name: "Jan Visser" };
  const again = { ...jan };
  const names = shortNames(peopleIn([ticket(10, { reporter: jan }), ticket(11, { assignee: again, helpers: [other] })]));
  assert.deepEqual([...names], [[1, "Jan"], [2, "Other"]]);
});

test("a ticket also knows the names of who only said or did something", () => {
  const messages = [{ author: { id: 3, name: "Ton" } }, { author: null, event: { type: "help", person: { id: 4, name: "Iris" } } }] as Message[];
  assert.deepEqual(everyoneIn({ ...ticket(10, { reporter: me }), messages } as Ticket).map((p) => p.id), [1, 3, 4]);
});

test("the done list: the first page stays up to date, the older ones follow it", () => {
  const done = (id: number, day: number) => ticket(id, { closedAt: `2026-12-${day}T10:00:00.000Z` });
  const first = [done(9, 24), done(8, 23)];
  assert.deepEqual(ids(joinPages(first, [])), [9, 8]);
  // 8 is in both, and 7 was closed again after the older page came in: then it is on the first page only.
  assert.deepEqual(ids(joinPages([done(7, 25), ...first], [done(9, 24), done(8, 23), done(7, 22), done(6, 21)])), [7, 9, 8, 6]);
  assert.deepEqual(ids(joinPages([done(8, 23)], [done(9, 24), done(8, 23), done(6, 21)])), [8, 6], "9 was opened again");
  assert.deepEqual(ids(joinPages([], [done(6, 21)])), [], "nothing left on the first page, so nothing after it either");
  // My reports start with the open ones. The older ones come from before 11 was sent, 10 was taken and 9 was closed.
  const open = (id: number, status: Status) => ticket(id, { status, closedAt: null });
  const now = [open(11, "new"), open(10, "busy"), done(9, 24), done(8, 23)];
  assert.deepEqual(joinPages(now, [open(10, "new"), open(9, "busy"), done(8, 23), done(7, 22)]), [...now, done(7, 22)]);
});

test("what an event says depends on who did it", () => {
  const says = (event: Message["event"], author: Person | null = me) => sentenceOf({ author, event });
  assert.equal(says({ type: "released", person: me }), "gaveBack");
  assert.equal(says({ type: "released", person: other }), "released", "a lead can do it with the work of somebody else");
  assert.equal(says({ type: "released", person: null }), "released", "the account of that person is gone");
  assert.equal(says({ type: "released", person: other }, null), "freed", "Rond does it when someone loses their role");
  assert.equal(says({ type: "released", person: null }, null), "free");
  assert.equal(says({ type: "status", status: "waiting" }), "nowWaiting");
  assert.equal(says({ type: "status", status: "busy" }), "nowBusy");
  assert.equal(says({ type: "urgent", urgent: false }), "notUrgent");
  assert.equal(says({ type: "closed" }), "closed");
});

const links = (text: string) => splitLinks(text).filter((p) => p.link).map((p) => p.text);

test("web addresses in a text", () => {
  assert.deepEqual(links("Kijk op https://example.com/a?b=1#c, of (http://example.com/x)."), ["https://example.com/a?b=1#c", "http://example.com/x"]);
  assert.deepEqual(links("javascript:alert(1) data:text/html,x www.example.com"), [], "only http and https");
  assert.deepEqual(links('<a href="https://example.com/">'), ["https://example.com/"]);
  assert.deepEqual(links("(zie https://example.com/Radio_(medium)). https://example.com/Radio_(U.S.)"), ["https://example.com/Radio_(medium)", "https://example.com/Radio_(U.S.)"], "a bracket that was opened in the address");
  assert.deepEqual(links("https://example.com/a(1).docx?b=2 https://example.com/foo(bar"), ["https://example.com/a(1).docx?b=2", "https://example.com/foo(bar"]);
  assert.deepEqual(links("https://rond.example.com@elsewhere.example/ https://example.com/@name?q=a@b"), ["https://example.com/@name?q=a@b"], "a name in front hides where it goes");
  for (const slashes of ["///", "////", "//\\", "///\\/"]) assert.deepEqual(links(`https:${slashes}rond.example.com@elsewhere.example/`), [], "a browser skips the extra ones");
  const text = "a https://example.com\n\nb";
  assert.equal(splitLinks(text).map((p) => p.text).join(""), text, "nothing gets lost");
});

const unsent = (body: string, now: Partial<{ phase: "message"; error: Error; calledOff: boolean; step: Step }> = {}) => ({ uploads: [], phase: null, error: null, calledOff: false, ...now, draft: { ...EMPTY, body, step: now.step ?? null } });
const OFFLINE = new Error("no connection");

test("closing a ticket takes along what was typed under it, but never a note", () => {
  const [box, own, nothing] = [unsent("It was the cable"), unsent("Typed in the dialog"), unsent("")];
  assert.equal(formFor("close", "reply", box, nothing), box);
  assert.equal(formFor("close", null, box, nothing), box, "not chosen yet: the dialog is a reply");
  assert.equal(formFor("close", null, nothing, unsent("")), nothing, "so what is typed in the dialog stands in the box as well");
  assert.equal(formFor("close", "reply", box, own), box, "the last one counts");
  assert.equal(formFor("close", null, nothing, own), own, "typed here when there was a note, which has been saved since then");
  for (const words of [box, nothing, unsent("On its way", { phase: "message", step: "close" })]) assert.equal(formFor("close", "note", words, nothing), nothing, "the reporter would read it");
});

test("a dialog that is opened again has the words that it was sent with", () => {
  const [other, nothing] = [unsent("Something else"), unsent("")];
  const reply = unsent("On its way", { phase: "message" });
  assert.equal(formFor("close", "reply", reply, nothing), nothing, "that is a reply, and it does not close the ticket");
  for (const [what, now] of Object.entries({ "on its way": { phase: "message" }, "did not arrive": { error: OFFLINE }, "called off": { calledOff: true } } as const)) {
    const sent = unsent("It was the cable", { ...now, step: "close" });
    assert.equal(formFor("close", "reply", sent, nothing), sent, `${what}: with the words of the box`);
    assert.equal(formFor("close", "reply", other, sent), sent, `${what}: with words of its own`);
    assert.equal(hasFailed(sent, "close"), what !== "on its way", what);
    assert.equal(hasFailed(sent, "reopen"), false, "another dialog");
  }
  assert.equal(hasFailed(unsent("A reply", { error: OFFLINE }), "close"), false, "the box says that");
});

test("whether the words arrived, when only the answer got lost", () => {
  const said = { kind: "reply", author: me, body: "It was the cable", attachments: [{ id: "a" }] } as Message;
  const words = { ...EMPTY, body: " It was the cable\n", attachments: said.attachments };
  assert.ok(isIn({ messages: [said] }, words, me.id));
  for (const message of [{ ...said, kind: "note" }, { ...said, author: other }, { ...said, author: null }, { ...said, body: "It is the cable" }, { ...said, attachments: [] }] as Message[]) assert.ok(!isIn({ messages: [message] }, words, me.id));
});

test("whether it arrived since Send was pressed", () => {
  const said = { id: 7, kind: "reply", author: me, body: "It was the cable", attachments: [] } as unknown as Message;
  const closed = { id: 8, kind: "event", author: me, body: "", attachments: [], event: { type: "closed" } } as unknown as Message;
  const reply: Draft = { ...EMPTY, mode: "reply", body: " It was the cable\n", after: 6 };
  const arrived = (messages: Message[], draft: Draft) => hasArrived({ messages }, draft, me.id);
  assert.ok(arrived([said], reply));
  assert.ok(!arrived([said], { ...reply, after: 7 }), "the same words from before: these are new ones");
  assert.ok(!arrived([{ ...said, author: other }], reply));
  assert.ok(!arrived([said], { ...reply, mode: "note" }));

  const close: Draft = { ...reply, step: "close" };
  const reopened = { ...closed, id: 9, author: other, event: { type: "reopened" } } as unknown as Message;
  assert.ok(arrived([said, closed], close));
  assert.ok(arrived([said, closed, reopened], close), "somebody opened it again since");
  assert.ok(!arrived([said], close), "only said, not closed");
  assert.ok(!arrived([closed], close), "closed with other words");
  assert.ok(arrived([closed], { ...close, body: "" }), "without a word");
  assert.ok(!arrived([closed], { ...close, body: "", after: 8 }), "that was the time before");
  assert.ok(!arrived([{ ...closed, author: other }], { ...close, body: "" }), "a colleague did it");
});

test("the same for a question to a colleague", () => {
  const note = { kind: "note", author: me, body: "Is it the cable?" } as Message;
  const there = { helpers: [other], messages: [note] };
  const question = { ...HELP, userId: other.id, body: " Is it the cable? " };
  assert.ok(isAsked(there, question, me.id));
  assert.ok(isAsked({ ...there, messages: [] }, { ...question, body: " " }, me.id), "nothing was written with it");
  assert.ok(!isAsked({ ...there, helpers: [] }, question, me.id), "somebody else is asked something with the same words");
  for (const message of [{ ...note, kind: "reply" }, { ...note, author: other }, { ...note, body: "Is it the plug?" }] as Message[]) assert.ok(!isAsked({ ...there, messages: [message] }, question, me.id));
  assert.ok(!isAsked(there, HELP, me.id), "nothing was asked");
});

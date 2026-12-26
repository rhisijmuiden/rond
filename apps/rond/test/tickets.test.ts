import assert from "node:assert/strict";
import { test } from "node:test";
import type { Ticket, TicketSummary } from "../server/ticket-view.ts";
import { ok, refused, report, somebody, startRond, upload, type Somebody, type TestPlatform } from "./helpers.ts";

let t: TestPlatform;
let [jan, fixer, helper, lead, admin] = [] as unknown as Somebody[];
test.beforeEach(async () => {
  t = await startRond();
  jan = somebody(t, "jan");
  fixer = somebody(t, "fixer", ["fixer"]);
  helper = somebody(t, "helper", ["fixer"]);
  lead = somebody(t, "lead", ["lead"]);
  admin = somebody(t, "boss", ["admin"]);
});
test.afterEach(() => t.stop());

const list = async (who: Somebody, url: string) => (await ok<{ tickets: TicketSummary[] }>(who("GET", url))).tickets;
const ids = async (who: Somebody, url: string) => (await list(who, url)).map((x) => x.id);
const read = (who: Somebody, id: number) => ok(who("GET", `/api/tickets/${id}`));
const act = (who: Somebody, id: number, action: string, body?: unknown) => ok(who("POST", `/api/tickets/${id}/${action}`, body));
/** The counts are made apart from the lists, so every time they are asked for here, they have to agree. */
const counts = async (who: Somebody): Promise<Record<string, number>> => {
  const answer = await ok<Record<string, number>>(who("GET", "/api/tickets/counts"));
  const unread = (tickets: TicketSummary[]) => tickets.filter((x) => x.unread).length;
  const mineUnread = unread(await list(who, "/api/tickets/mine"));
  if (!("open" in answer)) assert.deepEqual(answer, { mineUnread });
  else {
    const open = await list(who, "/api/tickets");
    const assigned = open.filter((x) => [x.assignee, ...x.helpers].some((p) => p?.id === who.id));
    assert.deepEqual(answer, { mineUnread, open: open.length, free: open.filter((x) => !x.assignee).length, assigned: assigned.length, assignedUnread: unread(assigned) });
  }
  return answer;
};

test("from report to done", async () => {
  const made = await ok<object>(jan("POST", "/api/tickets", { categoryId: 1, title: " No  sound\n on \u202e microphone 2 ", body: "\r\nSince this\u2066 morning\u2069.\r\nHelp!\u0007 \u{1f469}\u200d\u{1f4bb} ", attachmentIds: [await upload(jan)] }), 201);
  assert.deepEqual(made, { id: 1, goesTo: [fixer.person, helper.person] });

  let ticket = await read(jan, 1);
  assert.deepEqual([ticket.title, ticket.body, ticket.attachments.length], ["No sound on microphone 2", "Since this morning.\nHelp! \u{1f469}\u200d\u{1f4bb}", 1]);
  assert.deepEqual([ticket.status, ticket.reporter, ticket.assignee, ticket.helpers, ticket.messages, ticket.unread, ticket.closedAt], ["new", jan.person, null, [], [], false, null]);
  assert.deepEqual(ticket.category, { id: 1, name: { en: "Studio and broadcast", nl: "Studio en uitzending" } });
  assert.deepEqual([ticket.createdAt, ticket.updatedAt], [ticket.createdAt, ticket.createdAt]);
  assert.match(ticket.createdAt, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
  assert.deepEqual(Object.entries(ticket.can).filter(([, v]) => v).map(([k]) => k), ["reply", "close"]);

  ticket = await act(fixer, 1, "take");
  assert.deepEqual([ticket.status, ticket.assignee], ["busy", fixer.person]);
  assert.equal((await act(fixer, 1, "messages", { body: "Which studio?", waiting: true })).status, "waiting");
  assert.equal((await act(jan, 1, "messages", { body: "Studio 1" })).status, "busy");
  ticket = await act(fixer, 1, "helpers", { userId: helper.id, body: "Do you have a spare cable?" });
  assert.deepEqual(ticket.helpers, [helper.person]);
  await act(helper, 1, "messages", { body: "In the drawer", note: true });
  ticket = await act(helper, 1, "close", { body: "New cable, all good" });
  assert.deepEqual([ticket.status, ticket.assignee], ["done", fixer.person]);
  assert.equal(ticket.closedAt, ticket.updatedAt);

  assert.deepEqual(
    (await read(fixer, 1)).messages.map((m) => [m.kind, m.author?.name, m.event ?? m.body]),
    [
      ["event", "fixer", { type: "taken" }],
      ["reply", "fixer", "Which studio?"],
      ["reply", "jan", "Studio 1"],
      ["event", "fixer", { type: "help", person: helper.person }],
      ["note", "fixer", "Do you have a spare cable?"],
      ["note", "helper", "In the drawer"],
      ["reply", "helper", "New cable, all good"],
      ["event", "helper", { type: "closed" }],
    ],
  );

  assert.equal((await act(jan, 1, "messages", { body: "Thank you!" })).status, "done", "a thank you does not open it");
  ticket = await act(jan, 1, "reopen", { body: "It is gone again" });
  assert.deepEqual([ticket.status, ticket.closedAt, ticket.assignee], ["busy", null, fixer.person]);
  assert.deepEqual(ticket.messages.slice(-2).map((m) => m.event?.type ?? m.body), ["reopened", "It is gone again"]);
  ticket = await act(jan, 1, "close");
  assert.deepEqual([ticket.status, ticket.messages.at(-1)!.event], ["done", { type: "closed" }]);
});

test("closed at the time of its last change, also when the clock moves on meanwhile", async ({ mock }) => {
  const id = await report(jan);
  const { toISOString } = Date.prototype;
  let looked = 0;
  mock.method(Date.prototype, "toISOString", function (this: Date) {
    return toISOString.call(new Date(this.getTime() + looked++));
  });
  const ticket = await act(fixer, id, "close", { body: "Solved" });
  assert.ok(looked > 1);
  assert.equal(ticket.closedAt, ticket.updatedAt);
});

test("two people take it at the same time: one of them gets it", async () => {
  const id = await report(jan);
  const answers = await Promise.all([fixer, helper, lead, fixer].map((who) => who("POST", `/api/tickets/${id}/take`)));
  assert.deepEqual(answers.map((a) => a.status), [200, 409, 409, 200], "pressing twice is no mistake");
  assert.equal(answers[1]!.body.error, "already_taken");
  const ticket = await read(admin, id);
  assert.deepEqual([ticket.assignee, ticket.messages.length], [fixer.person, 1]);
});

test("passing on: give back, assign, ask for help", async () => {
  const id = await report(jan);
  await act(fixer, id, "take");
  await act(fixer, id, "messages", { body: "One question", waiting: true });
  let ticket = await act(fixer, id, "release");
  assert.deepEqual([ticket.status, ticket.assignee, ticket.messages.at(-1)!.event], ["new", null, { type: "released", person: fixer.person }]);

  const assign = (userId: number | null) => lead("PUT", `/api/tickets/${id}/assignee`, { userId });
  for (const wrong of [jan.id, 999]) await refused(assign(wrong), 400, "not_staff");
  await act(fixer, id, "helpers", { userId: helper.id });
  ticket = await ok(assign(helper.id));
  assert.deepEqual([ticket.status, ticket.assignee, ticket.helpers], ["busy", helper.person, []], "whoever gets it no longer helps");
  assert.deepEqual(ticket.messages.at(-1)!.event, { type: "assigned", person: helper.person });
  const { length } = ticket.messages;
  assert.equal((await ok(assign(helper.id))).messages.length, length, "nothing changed");
  assert.deepEqual((await ok(assign(lead.id))).messages.at(-1)!.event, { type: "taken" });
  ticket = await ok(assign(null));
  assert.deepEqual([ticket.status, ticket.messages.at(-1)!.event], ["new", { type: "released", person: lead.person }]);

  const ask = (userId: number) => fixer("POST", `/api/tickets/${id}/helpers`, { userId, body: " " });
  await act(fixer, id, "take");
  await refused(ask(jan.id), 400, "not_staff");
  await refused(ask(fixer.id), 409, "already_on_it");
  assert.equal((await ok(ask(helper.id))).messages.at(-1)!.kind, "event", "an empty text is no note");
  await refused(lead("POST", `/api/tickets/${id}/helpers`, { userId: helper.id }), 409, "already_on_it");
  ticket = await ok(helper("DELETE", `/api/tickets/${id}/helpers/${helper.id}`));
  assert.deepEqual([ticket.helpers, ticket.messages.at(-1)!.event], [[], { type: "helpEnded", person: helper.person }]);
  assert.equal((await ok(helper("DELETE", `/api/tickets/${id}/helpers/${helper.id}`))).messages.length, ticket.messages.length);
});

test("status, category and urgent", async () => {
  const id = await report(jan);
  const patch = (who: Somebody, body: object) => who("PATCH", `/api/tickets/${id}`, body);
  await refused(patch(fixer, { status: "waiting" }), 409, "no_assignee");
  assert.equal((await act(fixer, id, "messages", { body: "Is it urgent?", waiting: true })).status, "waiting", "asking something does not mean it is yours");
  assert.equal((await act(jan, id, "messages", { body: "Yes" })).status, "new");
  await act(fixer, id, "messages", { body: "Since when?", waiting: true });
  assert.equal((await act(helper, id, "take")).status, "waiting", "the question is still open");
  assert.equal((await act(lead, id, "messages", { body: "I know the answer" })).status, "waiting", "only the reporter can answer");

  assert.equal((await ok(patch(fixer, { status: "busy" }))).messages.at(-1)!.event!.status, "busy");
  for (const status of ["new", "done"]) assert.equal((await patch(fixer, { status })).status, 400);
  assert.deepEqual((await ok(patch(fixer, { categoryId: 4 }))).messages.at(-1)!.event, { type: "category", category: { en: "Studio and building", nl: "Studio en gebouw" } });
  await refused(patch(lead, { urgent: true, categoryId: 99 }), 400, "category_unknown");
  assert.equal((await read(fixer, id)).urgent, false, "all of it or nothing");
  const ticket = await ok(patch(lead, { urgent: true, categoryId: 4, status: "busy" }));
  assert.deepEqual([ticket.urgent, ticket.messages.at(-1)!.event], [true, { type: "urgent", urgent: true }]);
  assert.equal((await ok(patch(lead, { urgent: true }))).messages.length, ticket.messages.length, "what stays the same is no event");
});

test("wrong input", async () => {
  const id = await report(jan);
  const base = { categoryId: 1, title: "Title", body: "Body" };
  const wrong = [{ title: "ab" }, { title: "x".repeat(121) }, { title: " a " }, { body: "" }, { body: " \n " }, { body: "x".repeat(5001) }, { body: undefined }, { categoryId: "1" }, { attachmentIds: "x" }];
  for (const change of wrong) assert.equal((await jan("POST", "/api/tickets", { ...base, ...change })).body.error, "validation_failed", JSON.stringify(change));
  await refused(jan("POST", "/api/tickets", { ...base, categoryId: 99 }), 400, "category_unknown");
  for (const body of [{}, { body: "" }, { body: "x", note: true, waiting: true }, { body: "x", note: "yes" }]) await refused(fixer("POST", `/api/tickets/${id}/messages`, body), 400, "validation_failed");
  await refused(fixer("PATCH", `/api/tickets/${id}`, { urgent: true, status: "busy" }), 409, "no_assignee");
  await act(jan, id, "close", { body: "" });
  await refused(jan("POST", `/api/tickets/${id}/reopen`, {}), 400, "validation_failed");
  assert.equal((await ok<object[]>(jan("GET", "/api/tickets/mine").then((r) => ({ ...r, body: r.body.tickets })))).length, 1);
});

const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString();

test("a report that comes in again, because the answer got lost on the way back, is still one report", async () => {
  const pictures = { attachmentIds: [await upload(jan), await upload(jan)] };
  assert.equal(await report(jan, pictures), 1);
  await act(fixer, 1, "take");
  assert.equal(await report(jan, pictures), 1);
  assert.deepEqual(await ids(jan, "/api/tickets/mine"), [1]);

  const others = [{}, { title: "No light" }, { body: "Nor on 3" }, { categoryId: 2 }, { attachmentIds: [await upload(jan)] }];
  for (const time of ["first", "again"]) for (const [i, other] of others.entries()) assert.equal(await report(jan, other), 2 + i, `${time} ${JSON.stringify(other)}`);
  assert.equal(await report(fixer), 7, "somebody else with the same trouble");
  t.p.ctx.db.prepare("UPDATE tickets SET created_at = ?").run(minutesAgo(11));
  assert.equal(await report(jan), 8, "after ten minutes it is a new one");
});

test("also when the hour is full by then, or the category is gone", async () => {
  for (let i = 1; i <= 20; i++) await report(jan, { title: `Report ${i}` });
  assert.equal(await report(jan, { title: "Report 20" }), 20);
  await ok(admin("PUT", "/api/settings/categories/1", { name: { en: "Studio" }, fixerIds: [], archived: true }));
  assert.equal(await report(jan, { title: "Report 20" }), 20);
});

test("also when somebody moved it to another category meanwhile", async () => {
  for (const [i, more] of [{}, { title: "With a photo", attachmentIds: [await upload(jan)] }].entries()) {
    assert.equal(await report(jan, more), i + 1);
    await ok(fixer("PATCH", `/api/tickets/${i + 1}`, { categoryId: 2 }));
    assert.equal(await report(jan, more), i + 1);
  }
});

test("a message that comes in again is still one message", async () => {
  const id = await report(jan);
  const picture = await upload(fixer);
  const write = async (who: Somebody, message: object) => {
    const { messages, status } = await act(who, id, "messages", message);
    return [messages.length, status];
  };
  const question = { body: "Which studio?", waiting: true, attachmentIds: [picture] };
  for (let i = 0; i < 2; i++) assert.deepEqual(await write(fixer, question), [1, "waiting"]);
  for (let i = 0; i < 2; i++) assert.deepEqual(await write(jan, { body: "Studio 1" }), [2, "new"]);
  await act(fixer, id, "take");
  assert.deepEqual(await write(jan, { body: "Studio 1" }), [3, "busy"], "what happened meanwhile is no message");

  // The same words, but it does something, or somebody else says them.
  await ok(fixer("PATCH", `/api/tickets/${id}`, { status: "waiting" }));
  assert.deepEqual(await write(jan, { body: "Studio 1" }), [5, "busy"], "an answer to a new question");
  assert.deepEqual(await write(fixer, { body: "Studio 1" }), [6, "busy"]);
  for (let i = 0; i < 2; i++) assert.deepEqual(await write(fixer, { body: "Studio 1", note: true }), [7, "busy"]);
  assert.deepEqual(await write(fixer, { body: "Studio 1", waiting: true }), [8, "waiting"], "now it is a question");
  assert.deepEqual(await write(fixer, { body: "Studio 1", note: true }), [9, "waiting"], "something was said after that note");
  for (const n of [10, 11]) assert.deepEqual(await write(fixer, { body: "Studio 1", attachmentIds: [await upload(fixer)] }), [n, "waiting"], "one more photo");
  t.p.ctx.db.prepare("UPDATE ticket_messages SET created_at = ?").run(minutesAgo(11));
  assert.deepEqual(await write(fixer, { body: "Studio 1" }), [12, "waiting"]);
  t.p.ctx.db.prepare("UPDATE ticket_messages SET created_at = ?").run(minutesAgo(11));
  assert.deepEqual(await write(fixer, { body: "Studio 1" }), [13, "waiting"], "after ten minutes it is a new one");
  await ok(lead("PUT", `/api/tickets/${id}/assignee`, { userId: null }));
  t.p.ctx.db.prepare("UPDATE tickets SET reporter_id = ?, status = 'waiting' WHERE id = ?").run(fixer.id, id);
  for (let i = 0; i < 2; i++) assert.deepEqual(await write(fixer, { body: "It is mine", note: true }), [15, "waiting"], "a note about your own report is no answer");
});

test("a note in between makes no difference for a reply, or the reporter could tell that there is one", async () => {
  const id = await report(jan);
  for (const reply of [{ body: "Studio 1" }, { body: "Like this", attachmentIds: [await upload(jan)] }]) {
    await act(jan, id, "messages", reply);
    await act(fixer, id, "messages", { body: "I will give them a call", note: true });
    await act(jan, id, "messages", reply);
  }
  assert.deepEqual((await read(jan, id)).messages.map((m) => m.body), ["Studio 1", "Like this"]);
});

test("after it was closed the same words are news: it went wrong again", async () => {
  const id = await report(jan);
  const reply = { body: "Still nothing" };
  await act(jan, id, "messages", reply);
  await act(fixer, id, "close");
  for (const time of ["first", "again"]) {
    assert.equal(await report(jan), id + 1, time);
    assert.equal((await act(jan, id, "messages", reply)).messages.length, 3, time);
  }
});

test("the same pictures come in only once, so then it is the same one whatever happened since", async () => {
  const pictures = { attachmentIds: [await upload(jan)] };
  const reply = { body: "Like this", attachmentIds: [await upload(jan)] };
  const id = await report(jan, pictures);
  await act(jan, id, "messages", reply);
  await act(fixer, id, "messages", { body: "And the other one?", waiting: true });
  const { messages, status } = await act(jan, id, "messages", reply);
  assert.deepEqual([messages.length, status], [2, "waiting"], "the new question is not answered yet");
  await act(fixer, id, "close");
  assert.equal((await act(jan, id, "messages", reply)).messages.length, 3);
  assert.equal(await report(jan, pictures), id);
});

test("closing and opening again take pictures along, but only with a text", async () => {
  const id = await report(jan);
  const [a, b, c] = [await upload(fixer), await upload(fixer), await upload(jan)];
  const said = (ticket: Ticket) => ticket.messages.map((m) => [m.event?.type ?? m.body, m.attachments.map((x) => x.id)]);
  for (const body of [{ attachmentIds: [a] }, { body: " \n", attachmentIds: [a] }, { body: "Solved", attachmentIds: Array(7).fill(a) }]) await refused(fixer("POST", `/api/tickets/${id}/close`, body), 400, "validation_failed");
  await refused(fixer("POST", `/api/tickets/${id}/close`, { body: "Solved", attachmentIds: [a, c] }), 400, "attachment_unknown");
  assert.deepEqual([(await read(fixer, id)).status, said(await read(fixer, id))], ["new", []], "all of it or nothing");
  assert.deepEqual(said(await act(fixer, id, "close", { body: "Solved", attachmentIds: [b, a] })), [["Solved", [b, a]], ["closed", []]]);
  await refused(jan("POST", `/api/tickets/${id}/reopen`, { attachmentIds: [c] }), 400, "validation_failed");
  assert.deepEqual(said(await act(jan, id, "reopen", { body: "Not this one", attachmentIds: [c] })).slice(2), [["reopened", []], ["Not this one", [c]]]);
});

test("closing or opening again does not repeat words that are in already, and a reply after it does not either", async () => {
  for (const title of ["Only words", "With a picture"]) {
    const id = await report(jan, { title });
    for (const [who, action, body] of [[fixer, "close", "Solved"], [jan, "reopen", "It is back"]] as const) {
      const words = { body, attachmentIds: title === "Only words" ? [] : [await upload(who)] };
      // Every answer got lost on its way back, so the words are still in the box and go along with the next button.
      for (const button of ["messages", action, "messages"]) await act(who, id, button, words);
    }
    assert.deepEqual((await read(jan, id)).messages.map((m) => m.event?.type ?? m.body), ["Solved", "closed", "It is back", "reopened"], title);
  }
});

test("closing or opening again that comes in once more changes nothing", async () => {
  const id = await report(jan);
  const solved = { body: "Solved", attachmentIds: [await upload(fixer)] };
  const back = { body: "It is back", attachmentIds: [await upload(jan)] };
  const lines = async (who: Somebody, action: string, words?: object) => (await act(who, id, action, words)).messages.length;
  for (const words of [solved, solved, undefined]) assert.equal(await lines(fixer, "close", words), 2);
  await act(fixer, id, "messages", { body: "Between us", note: true });
  for (const [who, words] of [[helper, undefined], [helper, { body: "Solved" }], [fixer, { body: "Solved" }], [fixer, { ...solved, body: "And the light too" }], [fixer, { body: "Between us" }]] as const) await refused(who("POST", `/api/tickets/${id}/close`, words), 409, "ticket_closed");
  for (const words of [back, back]) assert.equal(await lines(jan, "reopen", words), 4);
  await refused(jan("POST", `/api/tickets/${id}/reopen`, { body: "And the light" }), 409, "ticket_open");
  assert.equal(await lines(fixer, "close", solved), 6, "it was open, so it closes once more");
  t.p.ctx.db.prepare("UPDATE ticket_messages SET created_at = ?").run(minutesAgo(11));
  await refused(fixer("POST", `/api/tickets/${id}/close`, { body: "Solved" }), 409, "ticket_closed");
});

test("asking a colleague that comes in again changes nothing", async () => {
  const id = await report(jan);
  const lines = async (who: Somebody, to: Somebody, body?: string) => (await act(who, id, "helpers", { userId: to.id, body })).messages.length;
  for (const time of ["first", "again"]) assert.equal(await lines(fixer, helper, "Do you have a cable?"), 2, time);
  await act(jan, id, "messages", { body: "Studio 1" });
  assert.equal(await lines(fixer, helper, "Do you have a cable?"), 3, "whatever was said since");
  for (const time of ["first", "again"]) assert.equal(await lines(fixer, lead), 4, time);
  const ask = (who: Somebody, body?: string) => who("POST", `/api/tickets/${id}/helpers`, { userId: helper.id, body });
  await refused(ask(lead, "Do you have a cable?"), 409, "already_on_it");
  await refused(ask(fixer, "And a microphone?"), 409, "already_on_it");
  t.p.ctx.db.prepare("UPDATE ticket_messages SET created_at = ?").run(minutesAgo(11));
  await refused(ask(fixer, "Do you have a cable?"), 409, "already_on_it");
});

test("at most 20 reports an hour for one person", async () => {
  for (let i = 0; i < 20; i++) await report(jan, { title: `Report ${i}` });
  await refused(jan("POST", "/api/tickets", { categoryId: 1, title: "One more", body: "x" }), 429, "too_many_tickets");
  await report(fixer);
  t.p.ctx.db.prepare("UPDATE tickets SET created_at = ? WHERE id = 1").run(new Date(Date.now() - 61 * 60_000).toISOString());
  assert.equal(await report(jan), 22);
});

test("at most 60 replies, closings and reopenings an hour for someone without a role, over all their tickets", async () => {
  const [one, two] = [await report(jan), await report(jan, { title: "No light" })];
  const insert = t.p.ctx.db.prepare("INSERT INTO ticket_messages (ticket_id, author_id, kind, internal, body, created_at) VALUES (?, ?, 'reply', 0, 'x', ?)");
  const wrote = (who: Somebody, times: number, minutesAgo: number) => {
    for (let i = 0; i < times; i++) insert.run(one, who.id, new Date(Date.now() - minutesAgo * 60_000).toISOString());
  };
  wrote(jan, 57, 59);
  wrote(jan, 5, 61);
  wrote(fixer, 100, 1);
  await act(jan, two, "messages", { body: "Number 58" });
  await act(jan, two, "close");
  await act(jan, two, "reopen", { body: "Number 60, with the event before it" });
  await act(jan, two, "messages", { body: "Number 60, with the event before it" }); // the same again is not one more
  await refused(jan("POST", `/api/tickets/${one}/messages`, { body: "One more" }), 429, "too_many_messages");
  await refused(jan("POST", `/api/tickets/${two}/close`), 429, "too_many_messages");
  await act(fixer, two, "close");
  await refused(jan("POST", `/api/tickets/${two}/reopen`, { body: "And again" }), 429, "too_many_messages");
  assert.equal((await read(jan, two)).messages.length, 5, "nothing was added");
  t.p.ctx.db.prepare("UPDATE ticket_messages SET created_at = '2026-01-01T00:00:00.000Z' WHERE author_id = ? AND ticket_id = ?").run(jan.id, one);
  await act(jan, two, "reopen", { body: "An hour later" });
});

test("numbers are never used again", async () => {
  await report(jan);
  const last = await report(jan, { title: "No light" });
  await ok(admin("DELETE", `/api/tickets/${last}`));
  assert.equal(await report(jan, { title: "No light" }), last + 1);
});

test("the reporter does not see how the work is divided, and cannot tell that there is something", async () => {
  const id = await report(jan);
  await act(fixer, id, "take");
  const before = await read(jan, id);
  const picture = await upload(fixer);
  await new Promise((resolve) => setTimeout(resolve, 5)); // so the time of a change would be different
  await act(fixer, id, "messages", { body: "SECRET note", note: true, attachmentIds: [picture] });
  await act(fixer, id, "helpers", { userId: helper.id, body: "SECRET question" });
  await ok(lead("PATCH", `/api/tickets/${id}`, { urgent: true }));
  await ok(fixer("DELETE", `/api/tickets/${id}/helpers/${helper.id}`));
  await act(fixer, id, "helpers", { userId: lead.id });

  const mine = (await list(jan, "/api/tickets/mine"))[0]!;
  assert.deepEqual([mine.unread, mine.urgent, mine.helpers, mine.updatedAt], [false, false, [], before.updatedAt]);
  assert.deepEqual(await counts(jan), { mineUnread: 0 });
  assert.deepEqual(await read(jan, id), before);
  await refused(jan("GET", `/api/attachments/${picture}`), 404, "not_found");

  const seen = await read(helper, id);
  assert.deepEqual([seen.urgent, seen.helpers, seen.messages.length], [true, [lead.person], 7]);
  assert.ok(seen.updatedAt > before.updatedAt);

  // Staff hears when nobody can tell the reporter that there is a question.
  assert.deepEqual([seen.reporterReachable, "reporterReachable" in before], [true, false]);
  for (const [values, reachable] of [
    ["mail_refused = email", false],
    ["email = 'new@example.com'", true],
    ["email = NULL", false],
  ] as const) {
    t.p.ctx.db.prepare(`UPDATE users SET ${values} WHERE id = ?`).run(jan.id);
    assert.equal((await read(helper, id)).reporterReachable, reachable, values);
  }

  // The fixer who reported something is staff there as well.
  const own = await report(fixer);
  await act(helper, own, "messages", { body: "We know", note: true });
  assert.equal((await read(fixer, own)).messages[0]!.body, "We know");
});

test("unread: for whoever reported it or works on it, when someone else added something", async () => {
  const id = await report(jan);
  assert.deepEqual(await counts(fixer), { mineUnread: 0, open: 1, free: 1, assigned: 0, assignedUnread: 0 });
  await ok(lead("PUT", `/api/tickets/${id}/assignee`, { userId: fixer.id }));
  assert.deepEqual(await counts(fixer), { mineUnread: 0, open: 1, free: 0, assigned: 1, assignedUnread: 1 });
  assert.deepEqual(await counts(jan), { mineUnread: 1 });
  assert.deepEqual(await counts(lead), { mineUnread: 0, open: 1, free: 0, assigned: 0, assignedUnread: 0 });

  assert.equal((await read(fixer, id)).unread, false);
  assert.equal((await counts(fixer)).assignedUnread, 0);
  await act(fixer, id, "messages", { body: "Working on it" });
  assert.equal((await counts(fixer)).assignedUnread, 0, "not for what you did yourself");
  await act(fixer, id, "helpers", { userId: helper.id });
  assert.deepEqual(await counts(helper), { mineUnread: 0, open: 1, free: 0, assigned: 1, assignedUnread: 1 });
  await act(jan, id, "messages", { body: "Great" });
  assert.deepEqual([(await counts(fixer)).assignedUnread, await counts(jan)], [1, { mineUnread: 0 }]);
  await act(fixer, id, "close");
  assert.deepEqual([await counts(jan), await counts(helper)], [{ mineUnread: 1 }, { mineUnread: 0, open: 0, free: 0, assigned: 0, assignedUnread: 0 }]);

  // Your own report, that you work on as well, counts in both.
  const own = await report(fixer);
  await act(fixer, own, "take");
  await act(helper, own, "messages", { body: "Me too", note: true });
  await report(jan, { title: "No light" });
  assert.deepEqual(await counts(fixer), { mineUnread: 1, open: 2, free: 1, assigned: 1, assignedUnread: 1 });
});

test("lists: urgent first, then the oldest; mine with the last 20 that are done", async () => {
  const [a, b, c] = [await report(jan), await report(fixer), await report(jan, { title: "No light" })];
  await ok(lead("PATCH", `/api/tickets/${c}`, { urgent: true }));
  assert.deepEqual(await ids(fixer, "/api/tickets"), [c, a, b]);
  await act(fixer, a, "messages", { body: "News" });
  assert.deepEqual(await ids(jan, "/api/tickets/mine"), [a, c], "the last changed on top");
  await act(jan, c, "close");
  assert.deepEqual([await ids(fixer, "/api/tickets"), await ids(jan, "/api/tickets/mine")], [[a, b], [a, c]]);

  const insert = t.p.ctx.db.prepare("INSERT INTO tickets (title, body, category_id, status, reporter_id, created_at, closed_at) VALUES (?, 'x', 1, 'done', ?, ?, ?)");
  for (let i = 0; i < 25; i++) insert.run(`Old ${i}`, jan.id, "2026-01-01T00:00:00.000Z", `2026-01-02T00:00:${10 + i}.000Z`);
  const mineOf = (who: Somebody, query = "") => ok<{ tickets: TicketSummary[]; older: number }>(who("GET", `/api/tickets/mine${query}`));
  const { tickets: mine, older } = await mineOf(jan);
  assert.deepEqual([mine.length, mine[1]!.id, mine[2]!.title, mine.at(-1)!.title, older], [21, c, "Old 24", "Old 6", 6]);
  const all = await mineOf(jan, "?all=1");
  assert.deepEqual([all.tickets.slice(0, 21), all.tickets.slice(21).map((x) => x.title), all.older], [mine, ["Old 5", "Old 4", "Old 3", "Old 2", "Old 1", "Old 0"], 0]);
  assert.deepEqual([await mineOf(fixer), await mineOf(fixer, "?all=1")], [{ tickets: await list(fixer, "/api/tickets/mine"), older: 0 }, await mineOf(fixer)], "without older ones it is the same");
  t.p.ctx.db.prepare("INSERT INTO ticket_messages (ticket_id, author_id, kind, internal, body, created_at) SELECT id, ?, 'reply', 0, 'x', closed_at FROM tickets WHERE title LIKE 'Old %'").run(fixer.id);
  assert.deepEqual(await counts(jan), { mineUnread: 20 }, "what is no longer in the list does not count");
});

test("what every open browser keeps asking for does not walk through everything that was ever closed", async () => {
  const { db } = t.p.ctx;
  const prepare = db.prepare.bind(db);
  const asked = new Set<string>();
  db.prepare = (sql) => prepare((asked.add(sql), sql));
  for (const url of ["/api/tickets/counts", "/api/tickets", "/api/tickets/mine", "/api/tickets/mine?all=1", "/api/categories", "/api/team"]) await ok(fixer("GET", url));
  const steps = [...asked].flatMap((sql) => (prepare(`EXPLAIN QUERY PLAN ${sql}`).all() as { detail: string }[]).map((step) => step.detail));
  const walks = steps.filter((step) => /^SCAN (t|m|h|s|tickets|ticket_\w+)\b/.test(step));
  assert.ok(walks.length > 0);
  for (const step of walks) assert.match(step, /USING (COVERING )?INDEX tickets_open/);
});

test("done: in pages, and search by number or words", async () => {
  const insert = t.p.ctx.db.prepare("INSERT INTO tickets (title, body, category_id, status, reporter_id, created_at, closed_at) VALUES (?, ?, 1, 'done', ?, ?, ?)");
  // Closed at the same moment in groups of ten: the order within such a group must not make a page miss one.
  for (let i = 0; i < 120; i++) insert.run(`Ticket ${i}`, i === 7 ? "100% broken_cable\\here" : "Printer in studio", jan.id, "2026-01-01T00:00:00.000Z", `2026-01-02T00:00:${10 + Math.floor(i / 10)}.000Z`);
  const open = await report(jan, { title: "Printer is open" });
  const page = async (query: string) => ok<{ tickets: TicketSummary[]; more: boolean }>(fixer("GET", `/api/tickets/done?${query}`));

  const after = (last: TicketSummary) => `before=${last.closedAt}&beforeId=${last.id}`;
  const seen: TicketSummary[] = [];
  const pages: [number, boolean][] = [];
  for (let more = true; more; ) {
    const last = seen.at(-1);
    const res = await page(last ? after(last) : "q=");
    pages.push([res.tickets.length, res.more]);
    seen.push(...res.tickets);
    more = res.more;
    // The page goes on where it was, whatever happens to the last one meanwhile.
    if (pages.length === 1) await ok(admin("DELETE", `/api/tickets/${seen.at(-1)!.id}`));
    if (pages.length === 2) await act(jan, seen.at(-1)!.id, "reopen", { body: "It is back" });
  }
  assert.deepEqual(pages, [[50, true], [50, true], [20, false]]);
  assert.deepEqual(seen.map((x) => x.id), Array.from({ length: 120 }, (_, i) => 120 - i));

  const search = async (q: string) => (await page(`q=${encodeURIComponent(q)}`)).tickets.map((x) => x.id);
  assert.deepEqual(await search("#8"), [8]);
  assert.deepEqual((await search("12")).includes(12), true);
  assert.deepEqual(await search("BROKEN_cable 100%"), [8], "words in any order");
  for (const [q, n] of [["%", 1], ["_", 1], ["\\", 1], ["printer studio", 50], ["printer cable", 0], ["  ", 50]] as const) assert.equal((await search(q)).length, n, q);
  assert.equal((await search(String(open))).length, 0, "only what is done");
  const rest = await page(`q=printer&${after(seen.find((x) => x.id === 60)!)}`);
  assert.deepEqual([rest.tickets[0]!.id, rest.tickets.length, rest.more], [59, 50, true]);
  assert.equal((await search("printer ".repeat(1000))).length, 50, "what is too long is cut off");
  const time = "2026-01-02T00:00:12.000Z";
  for (const half of ["before=abc&beforeId=3", `before=${time}`, "beforeId=3", `before=${time}&beforeId=x`]) assert.equal((await fixer("GET", `/api/tickets/done?${half}`)).status, 400, half);
});

test("search does not mind capitals, also not with accents", async () => {
  const insert = t.p.ctx.db.prepare("INSERT INTO tickets (title, body, category_id, status, created_at, closed_at) VALUES (?, ?, 1, 'done', '2026-01-01T00:00:00.000Z', '2026-01-02T00:00:00.000Z')");
  const found = async (q: string) => (await ids(fixer, `/api/tickets/done?q=${encodeURIComponent(q)}`)).reverse();
  for (const [title, body] of [["Café screen", "x"], ["CAFÉ SCREEN", "x"], ["Screen", "The café is dark"], ["Cafe screen", "x"], ["Één cable", "from André's desk"]] as const) insert.run(title, body);
  for (const q of ["café", "Café", "CAFÉ", "screen CAFÉ"]) assert.deepEqual(await found(q), [1, 2, 3], q);
  for (const q of ["één", "ÉÉN", "ANDRÉ'S", "andré cable"]) assert.deepEqual(await found(q), [5], q);
  assert.deepEqual([await found("cafe"), await found("café cable")], [[4], []], "with another letter it is another word");
});

test("somebody who was deleted stays in the history without a name", async () => {
  const id = await report(jan);
  await act(fixer, id, "take");
  await act(fixer, id, "messages", { body: "Done soon" });
  await ok(admin("DELETE", `/api/users/${jan.id}`));
  await ok(admin("DELETE", `/api/users/${fixer.id}`));
  const ticket = await read(admin, id);
  assert.deepEqual([ticket.reporter, ticket.assignee, ticket.status], [null, null, "new"]);
  assert.deepEqual(ticket.messages.map((m) => [m.author, m.event ?? m.body]), [
    [null, { type: "taken" }],
    [null, "Done soon"],
    [null, { type: "released", person: null }],
  ]);
});

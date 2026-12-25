import assert from "node:assert/strict";
import { test } from "node:test";
import type { TicketSummary } from "../server/ticket-view.ts";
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
  await refused(ask(helper.id), 409, "already_on_it");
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

test("at most 20 reports an hour for one person", async () => {
  for (let i = 0; i < 20; i++) await report(jan);
  await refused(jan("POST", "/api/tickets", { categoryId: 1, title: "One more", body: "x" }), 429, "too_many_tickets");
  await report(fixer);
  t.p.ctx.db.prepare("UPDATE tickets SET created_at = ? WHERE id = 1").run(new Date(Date.now() - 61 * 60_000).toISOString());
  assert.equal(await report(jan), 22);
});

test("at most 60 replies, closings and reopenings an hour for someone without a role, over all their tickets", async () => {
  const [one, two] = [await report(jan), await report(jan)];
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
  const last = await report(jan);
  await ok(admin("DELETE", `/api/tickets/${last}`));
  assert.equal(await report(jan), last + 1);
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
  await report(jan);
  assert.deepEqual(await counts(fixer), { mineUnread: 1, open: 2, free: 1, assigned: 1, assignedUnread: 1 });
});

test("lists: urgent first, then the oldest; mine with the last 20 that are done", async () => {
  const [a, b, c] = [await report(jan), await report(fixer), await report(jan)];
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

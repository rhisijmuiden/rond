/** Who may do what: every route of the app as every kind of person, and whether `can` tells the same story. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { allRoutes, browser, startTestPlatform } from "../../../packages/platform/test/helpers.ts";
import { refusal } from "../server/ticket-rules.ts";
import { jpeg, ok, png, refused, somebody, startRond, upload, type Somebody, type TestPlatform } from "./helpers.ts";

/** customer reported the ticket, assignee has it, helper was asked for help; other and fixer have nothing to do with it. */
const WHO = ["visitor", "customer", "other", "fixer", "helper", "assignee", "lead", "admin"] as const;
type Who = (typeof WHO)[number];
type Call = Somebody | ReturnType<typeof browser>;

let t: TestPlatform;
let people: Record<Who, Call>;
let id: Record<Exclude<Who, "visitor">, number>;
let pictures: { report: string; note: string };

test.before(async () => {
  t = await startRond();
  const signedIn = {
    customer: somebody(t, "customer"),
    other: somebody(t, "other"),
    fixer: somebody(t, "fixer", ["fixer"]),
    helper: somebody(t, "helper", ["fixer"]),
    assignee: somebody(t, "assignee", ["fixer"]),
    lead: somebody(t, "lead", ["lead"]),
    admin: somebody(t, "boss", ["admin"]),
  };
  people = { visitor: browser(t.p), ...signedIn };
  id = Object.fromEntries(Object.entries(signedIn).map(([name, who]) => [name, who.id])) as typeof id;
  pictures = { report: await upload(signedIn.customer), note: await upload(signedIn.fixer) };
  const ticket = newTicket("free");
  const note = await ok(signedIn.fixer("POST", `/api/tickets/${ticket}/messages`, { body: "Between us", note: true, attachmentIds: [pictures.note] }));
  assert.equal(note.messages.length, 1);
  t.p.ctx.db.prepare("UPDATE attachments SET ticket_id = ? WHERE id = ?").run(ticket, pictures.report);
});
test.after(() => t.stop());

type State = "free" | "busy" | "done";
function newTicket(state: State) {
  const { db } = t.p.ctx;
  const at = new Date(Date.now() - 2 * 60 * 60_000).toISOString(); // longer ago than what the limit per hour looks at
  const { lastInsertRowid } = db
    .prepare("INSERT INTO tickets (title, body, category_id, status, reporter_id, assignee_id, created_at, closed_at) VALUES ('Table', 'x', 1, ?, ?, ?, ?, ?)")
    .run(state === "free" ? "new" : state, id.customer, state === "free" ? null : id.assignee, at, state === "done" ? at : null);
  if (state !== "free") db.prepare("INSERT INTO ticket_helpers (ticket_id, user_id) VALUES (?, ?)").run(lastInsertRowid, id.helper);
  return Number(lastInsertRowid);
}
function newCategory() {
  const name = `Category ${Math.random()}`;
  return Number(t.p.ctx.db.prepare("INSERT INTO categories (name_en, name_nl, position) VALUES (?, ?, 99)").run(name, name).lastInsertRowid);
}

const allCategories = () => (t.p.ctx.db.prepare("SELECT id FROM categories").all() as { id: number }[]).map((c) => c.id);
const text = { body: "Hello" };

interface Case {
  route: string;
  /** Expected status for everyone in WHO. */
  expect: string;
  url?: () => string;
  body?: () => unknown;
  state?: State;
}
//                                                     visitor cust other fixer helper assignee lead admin
const EVERYBODY = "401 200 200 200 200 200 200 200";
const STAFF = "    401 403 403 200 200 200 200 200";
const ADMIN = "    401 403 403 403 403 403 403 200";
const READER = "   401 200 404 200 200 200 200 200";
const TICKET_STAFF = "401 403 404 200 200 200 200 200";
const TICKET_LEAD = "401 403 404 403 403 403 200 200";
const CASES: Case[] = [
  { route: "GET /api/categories", expect: EVERYBODY },
  { route: "GET /api/settings/categories", expect: ADMIN },
  { route: "POST /api/settings/categories", expect: ADMIN, body: () => ({ name: { en: `Name ${Math.random()}` }, fixerIds: [] }) },
  { route: "PUT /api/settings/categories/order", expect: ADMIN, body: () => ({ ids: allCategories() }) },
  { route: "PUT /api/settings/categories/:id", expect: ADMIN, url: () => `/api/settings/categories/${newCategory()}`, body: () => ({ name: { en: `Name ${Math.random()}` }, fixerIds: [], archived: true }) },
  { route: "DELETE /api/settings/categories/:id", expect: ADMIN, url: () => `/api/settings/categories/${newCategory()}` },
  { route: "GET /api/settings/mail/waiting", expect: ADMIN },
  { route: "GET /api/settings/mailbox", expect: ADMIN },
  { route: "PATCH /api/settings/mailbox", expect: ADMIN, body: () => ({ own: [] }) },
  { route: "POST /api/settings/mailbox/on", expect: ADMIN.replace("200", "409"), body: () => ({ categoryId: 1 }) }, // Rond has no mailbox here
  { route: "POST /api/settings/mailbox/off", expect: ADMIN },
  { route: "POST /api/settings/mailbox/look", expect: ADMIN },
  { route: "GET /api/settings/mailbox/mails", expect: ADMIN },
  { route: "POST /api/settings/mailbox/mails/:id/ticket", expect: ADMIN.replace("200", "404") },
  { route: "POST /api/settings/mailbox/mails/:id/add", expect: ADMIN.replace("200", "404"), body: () => ({ ticketId: 1 }) },
  { route: "POST /api/settings/mailbox/mails/:id/again", expect: ADMIN.replace("200", "404") },
  { route: "POST /api/settings/mailbox/mails/done", expect: ADMIN, body: () => ({ ids: [1] }) },
  { route: "GET /api/team", expect: STAFF },
  { route: "PUT /api/team/me", expect: STAFF, body: () => ({ mailNew: true }) },

  { route: "POST /api/attachments", expect: EVERYBODY.replaceAll("200", "201"), body: () => png() },
  { route: "GET /api/attachments/:id", expect: READER, url: () => `/api/attachments/${pictures.report}` },
  { route: "GET /api/attachments/:id", expect: TICKET_STAFF.replace("403", "404"), url: () => `/api/attachments/${pictures.note}` },
  { route: "GET /api/attachments/:id/small", expect: READER, url: () => `/api/attachments/${pictures.report}/small` },
  { route: "GET /api/attachments/:id/small", expect: TICKET_STAFF.replace("403", "404"), url: () => `/api/attachments/${pictures.note}/small` },
  { route: "PUT /api/attachments/:id/small", expect: READER.replaceAll("200", "403"), url: () => `/api/attachments/${pictures.report}/small`, body: () => jpeg() },
  { route: "DELETE /api/attachments/:id", expect: READER.replaceAll("200", "403"), url: () => `/api/attachments/${pictures.report}` },

  { route: "POST /api/tickets", expect: EVERYBODY.replaceAll("200", "201"), body: () => ({ categoryId: 1, title: "New one", ...text }) },
  { route: "GET /api/tickets/mine", expect: EVERYBODY },
  { route: "GET /api/tickets/counts", expect: EVERYBODY },
  { route: "GET /api/tickets", expect: STAFF },
  { route: "GET /api/tickets/done", expect: STAFF },

  { route: "GET /api/tickets/:id", expect: READER },
  { route: "POST /api/tickets/:id/messages", expect: READER, body: () => text },
  { route: "POST /api/tickets/:id/messages", expect: READER, body: () => text, state: "done" },
  { route: "POST /api/tickets/:id/messages", expect: TICKET_STAFF, body: () => ({ ...text, note: true }) },
  { route: "POST /api/tickets/:id/messages", expect: TICKET_STAFF, body: () => ({ ...text, note: true }), state: "done" },
  { route: "POST /api/tickets/:id/messages", expect: TICKET_STAFF, body: () => ({ ...text, waiting: true }) },
  { route: "POST /api/tickets/:id/messages", expect: TICKET_STAFF.replaceAll("200", "409"), body: () => ({ ...text, waiting: true }), state: "done" },
  { route: "POST /api/tickets/:id/take", expect: TICKET_STAFF, state: "free" },
  { route: "POST /api/tickets/:id/take", expect: "401 403 404 409 409 200 409 409" }, // the assignee pressed twice
  { route: "POST /api/tickets/:id/take", expect: TICKET_STAFF.replaceAll("200", "409"), state: "done" },
  { route: "POST /api/tickets/:id/release", expect: "401 403 404 403 403 200 403 403" },
  { route: "POST /api/tickets/:id/release", expect: "401 403 404 403 403 409 403 403", state: "done" },
  { route: "PUT /api/tickets/:id/assignee", expect: TICKET_LEAD, body: () => ({ userId: id.fixer }) },
  { route: "PUT /api/tickets/:id/assignee", expect: TICKET_LEAD.replaceAll("200", "409"), body: () => ({ userId: id.fixer }), state: "done" },
  { route: "POST /api/tickets/:id/helpers", expect: TICKET_STAFF, body: () => ({ userId: id.fixer }) },
  { route: "POST /api/tickets/:id/helpers", expect: TICKET_STAFF.replaceAll("200", "409"), body: () => ({ userId: id.fixer }), state: "done" },
  { route: "DELETE /api/tickets/:id/helpers/:userId", expect: TICKET_STAFF },
  { route: "DELETE /api/tickets/:id/helpers/:userId", expect: TICKET_STAFF.replaceAll("200", "409"), state: "done" },
  { route: "PATCH /api/tickets/:id", expect: TICKET_STAFF, body: () => ({ status: "waiting" }) },
  { route: "PATCH /api/tickets/:id", expect: TICKET_STAFF.replaceAll("200", "409"), body: () => ({ status: "waiting" }), state: "free" },
  { route: "PATCH /api/tickets/:id", expect: TICKET_STAFF, body: () => ({ categoryId: 2 }) },
  { route: "PATCH /api/tickets/:id", expect: TICKET_STAFF.replaceAll("200", "409"), body: () => ({ categoryId: 2 }), state: "done" },
  { route: "PATCH /api/tickets/:id", expect: TICKET_LEAD, body: () => ({ urgent: true }) },
  { route: "PATCH /api/tickets/:id", expect: TICKET_LEAD, body: () => ({ status: "waiting", categoryId: 2, urgent: true }) },
  { route: "POST /api/tickets/:id/close", expect: READER },
  { route: "POST /api/tickets/:id/close", expect: READER.replaceAll("200", "409"), state: "done" },
  { route: "POST /api/tickets/:id/reopen", expect: READER, body: () => text, state: "done" },
  { route: "POST /api/tickets/:id/reopen", expect: READER.replaceAll("200", "409"), body: () => text },
  { route: "DELETE /api/tickets/:id", expect: "401 403 404 403 403 403 403 200" },
  { route: "DELETE /api/tickets/:id", expect: "401 403 404 403 403 403 403 200", state: "done" },
];

const address = (c: Case, ticket = newTicket(c.state ?? "busy")) => c.url?.() ?? c.route.split(" ")[1]!.replace(":id", String(ticket)).replace(":userId", String(id.helper));
const request = (who: Call, c: Case, url = address(c)) => who(c.route.split(" ")[0]!, url, c.body?.());

test("every route of the app is in the table", async () => {
  const bare = await startTestPlatform();
  const ofPlatform = new Set(allRoutes(bare.p).map((r) => `${r.method} ${r.url}`));
  await bare.stop();
  const ours = allRoutes(t.p).map((r) => `${r.method} ${r.url}`).filter((r) => !ofPlatform.has(r) && !r.startsWith("HEAD "));
  assert.deepEqual([...new Set(CASES.map((c) => c.route))].sort(), ours.sort());
});

test("who may do what", async () => {
  for (const c of CASES) {
    const expected = c.expect.trim().split(/\s+/).map(Number);
    assert.equal(expected.length, WHO.length);
    for (const [i, who] of WHO.entries()) {
      const res = await request(people[who], c);
      assert.equal(res.status, expected[i], `${c.route} ${JSON.stringify(c.body?.()) ?? ""} as ${who}, ticket ${c.state ?? "busy"}: ${JSON.stringify(res.body)}`);
      if (res.status === 403) assert.equal(res.body.error, "forbidden");
      if (res.status === 404) assert.equal(res.body.error, "not_found");
    }
  }
});

test("a ticket you may not see answers the same as one that does not exist, whatever you send", async () => {
  for (const c of CASES.filter((x) => x.route.includes("/api/tickets/:id"))) {
    for (const body of [c.body?.(), {}, { nonsense: 1 }, undefined]) {
      const [hidden, missing] = [address(c), address(c, 999_999)];
      const answers = [await people.other(c.route.split(" ")[0]!, hidden, body), await people.other(c.route.split(" ")[0]!, missing, body), await people.fixer(c.route.split(" ")[0]!, missing, body)];
      for (const a of answers) assert.deepEqual([a.status, a.body], [404, { error: "not_found", message: "not_found" }], c.route);
    }
  }
  for (const odd of ["0", "-1", "1.5", "abc", "1e999", "%00"]) await refused(people.admin("GET", `/api/tickets/${odd}`), 404, "not_found");
});

test("`can` says exactly what the routes allow", async () => {
  const tries: Record<string, Omit<Case, "expect" | "state">> = {
    reply: { route: "POST /api/tickets/:id/messages", body: () => text },
    note: { route: "POST /api/tickets/:id/messages", body: () => ({ ...text, note: true }) },
    take: { route: "POST /api/tickets/:id/take" },
    release: { route: "POST /api/tickets/:id/release" },
    assign: { route: "PUT /api/tickets/:id/assignee", body: () => ({ userId: id.lead }) },
    help: { route: "POST /api/tickets/:id/helpers", body: () => ({ userId: id.admin }) },
    status: { route: "PATCH /api/tickets/:id", body: () => ({ status: "busy" }) },
    category: { route: "PATCH /api/tickets/:id", body: () => ({ categoryId: 3 }) },
    urgent: { route: "PATCH /api/tickets/:id", body: () => ({ urgent: true }) },
    close: { route: "POST /api/tickets/:id/close", body: () => ({}) },
    reopen: { route: "POST /api/tickets/:id/reopen", body: () => text },
    delete: { route: "DELETE /api/tickets/:id" },
  };
  for (const state of ["free", "busy", "done"] as const) {
    for (const who of WHO.filter((w) => w !== "visitor" && w !== "other")) {
      const { can } = await ok(people[who]("GET", `/api/tickets/${newTicket(state)}`));
      assert.deepEqual(Object.keys(can).sort(), Object.keys(tries).sort());
      for (const [action, c] of Object.entries(tries)) {
        const res = await request(people[who], { ...c, expect: "", state });
        // Taking what you already have does nothing, so there is no button for it but it is no mistake either.
        if (action === "take" && who === "assignee" && state === "busy") assert.deepEqual([can.take, res.status], [false, 200]);
        else assert.equal(res.status === 200, can[action as keyof typeof can], `${action} as ${who} on a ${state} ticket: ${res.status}`);
      }
    }
  }
});

test("a role decides, not the name on the ticket", () => {
  // Cannot happen with an open ticket, because losing a role frees the work. Still, being the assignee gives no rights.
  const former = { id: 7, roles: [] };
  const ticket = { status: "busy", reporterId: 7, assigneeId: 7 } as const;
  for (const action of ["note", "ask", "release", "status", "help", "assign"] as const) assert.equal(refusal(action, ticket, former)?.statusCode, 403, action);
});

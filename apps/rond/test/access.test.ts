/** Who may do what: every route of the app as every kind of person, and whether `can` tells the same story. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { allRoutes, browser, startTestPlatform } from "../../../packages/platform/test/helpers.ts";
import type { Project } from "../shared/projects/contract.ts";
import type { Proposal, ProposalKind } from "../shared/software/contract.ts";
import { versionOf } from "../server/software/view.ts";
import { refusal } from "../server/ticket-rules.ts";
import { addCategories, doc, fields, p } from "./handbook-world.ts";
import { jpeg, ok, png, refused, somebody, startRond, upload, type Somebody, type TestPlatform } from "./helpers.ts";

/** customer reported the ticket, assignee has it, helper was asked for help; other and fixer have nothing to do with it. */
const WHO = ["visitor", "customer", "other", "fixer", "helper", "assignee", "lead", "admin"] as const;
type Who = (typeof WHO)[number];
type Call = Somebody | ReturnType<typeof browser>;

let t: TestPlatform;
let people: Record<Who, Call>;
let id: Record<Exclude<Who, "visitor">, number>;
let pictures: { report: string; note: string; article: string; draft: string; idea: string };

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
  pictures = { report: await upload(signedIn.customer), note: await upload(signedIn.fixer), article: await upload(signedIn.customer), draft: await upload(signedIn.fixer), idea: await upload(signedIn.customer) };
  const ticket = newTicket("free");
  const note = await ok(signedIn.fixer("POST", `/api/tickets/${ticket}/messages`, { body: "Between us", note: true, attachmentIds: [pictures.note] }));
  assert.equal(note.messages.length, 1);
  t.p.ctx.db.prepare("UPDATE attachments SET ticket_id = ? WHERE id = ?").run(ticket, pictures.report);
  addCategories(t, "Studio");
  // The customer had a role when they put this one in an article.
  const { version, draft } = newArticle();
  t.p.ctx.db.prepare("INSERT INTO article_pictures (attachment_id, version_id, draft_id) VALUES (?, ?, NULL), (?, NULL, ?)").run(pictures.article, version, pictures.draft, draft);
  t.p.ctx.db.prepare("INSERT INTO proposal_pictures (attachment_id, proposal_id, position) VALUES (?, ?, 0)").run(pictures.idea, newProposal("idea").proposal);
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

/** An article with two versions, and of the fixer an answer and a draft. */
function newArticle() {
  const { db } = t.p.ctx;
  const at = new Date().toISOString();
  const text = (words: string) => ["howto", "Restart", "", JSON.stringify(doc(p(words)))];
  const add = (sql: string, ...values: (string | number)[]) => Number(db.prepare(sql).run(...values).lastInsertRowid);
  const article = add("INSERT INTO articles (category_id, kind, title, created_at) VALUES (1, 'howto', 'Restart', ?)", at);
  const [version, newest] = ["Press it", "Press it twice"].map((words) => add("INSERT INTO article_versions (article_id, author_id, created_at, kind, title, also_called, doc) VALUES (?, ?, ?, ?, ?, ?, ?)", article, id.lead, at, ...text(words)));
  const check = add("INSERT INTO article_checks (article_id, user_id, at, problem) VALUES (?, ?, ?, 'It stays dark')", article, id.fixer, at);
  const draft = add("INSERT INTO article_drafts (user_id, article_id, base_version_id, saved_at, kind, title, also_called, doc) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", id.fixer, article, newest!, at, ...text("Press it"));
  return { article, version: version!, newest: newest!, check, draft, at };
}
/** Of the article that was made last. */
const newest = () => (t.p.ctx.db.prepare("SELECT MAX(id) AS id FROM article_versions").get() as { id: number }).id;
const savedAt = () => (t.p.ctx.db.prepare("SELECT saved_at AS at FROM article_drafts ORDER BY id DESC").get() as { at: string }).at;
const newTitle = () => Number(t.p.ctx.db.prepare("INSERT INTO articles (title, created_at) VALUES ('Missed', '')").run().lastInsertRowid);
const newLink = () => Number(t.p.ctx.db.prepare("INSERT INTO links (category_id, name, url, purpose, also_called, only_here) VALUES (1, 'Player', 'https://player.example.com/', '', '', 0)").run().lastInsertRowid);
function newMainCategory() {
  const name = `Category ${Math.random()}`;
  return Number(t.p.ctx.db.prepare("INSERT INTO handbook_categories (name_en, name_nl, position) VALUES (?, ?, 99)").run(name, name).lastInsertRowid);
}
const allMainCategories = () => (t.p.ctx.db.prepare("SELECT id FROM handbook_categories").all() as { id: number }[]).map((c) => c.id);
const allCategories = () => (t.p.ctx.db.prepare("SELECT id FROM categories").all() as { id: number }[]).map((c) => c.id);
const text = { body: "Hello" };

/** helper was put on it, assignee has a subtask to do in it, customer said something. A subtask of nobody, and a ticket behind one. */
function newProject({ hidden = false, done = false } = {}) {
  const { db } = t.p.ctx;
  const at = new Date(Date.now() - 2 * 60 * 60_000).toISOString();
  const add = (sql: string, ...values: (string | number | null)[]) => Number(db.prepare(sql).run(...values).lastInsertRowid);
  const project = add("INSERT INTO projects (name, column_name, position, hidden, done_at, created_at) VALUES ('Table', 'now', 0, ?, ?, ?)", Number(hidden), done ? at : null, at);
  add("INSERT INTO project_people (project_id, user_id, added_at, added_by) VALUES (?, ?, ?, ?)", project, id.helper, at, id.lead);
  const subtask = (person: number | null, ticket: number | null = null) => add("INSERT INTO project_subtasks (project_id, position, name, kind, person_id, ticket_id, created_at) VALUES (?, 0, 'Cables', 'task', ?, ?, ?)", project, person, ticket, at);
  const comment = add("INSERT INTO project_comments (project_id, author_id, staff_only, created_at, body) VALUES (?, ?, 0, ?, 'Hello')", project, id.customer, at);
  return { project, his: subtask(id.assignee), free: subtask(null), ticket: subtask(null, newTicket("busy")), comment };
}

type Decided = "open" | "approved" | "declined";
/** An idea of customer, or a plan of fixer. customer said something. */
function newProposal(kind: ProposalKind, state: Decided = "open") {
  const { db } = t.p.ctx;
  const at = new Date(Date.now() - 2 * 60 * 60_000).toISOString();
  const add = (sql: string, ...values: (string | number | null)[]) => Number(db.prepare(sql).run(...values).lastInsertRowid);
  const proposal = add("INSERT INTO proposals (kind, title, why, what, author_id, created_at, state, decided_at) VALUES (?, 'Table', 'Useful', ?, ?, ?, ?, ?)", kind, kind === "plan" ? "All of it" : "", kind === "plan" ? id.fixer : id.customer, at, state, state === "open" ? null : at);
  return { proposal, comment: add("INSERT INTO proposal_comments (proposal_id, author_id, created_at, body) VALUES (?, ?, ?, 'Hello')", proposal, id.customer, at) };
}
const newSoftware = () => Number(t.p.ctx.db.prepare("INSERT INTO software (name, about, icon, url) VALUES (?, '', 'app', '')").run(`Player ${Math.random()}`).lastInsertRowid);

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
const OWN_DRAFT = "  401 403 403 200 404 404 404 404";
type Made = ReturnType<typeof newProject>;
/** One route of a project: open, hidden and done. Without a role a hidden one is not there. `whenDone`: what is allowed stays allowed then. */
function ofProject(route: string, expect: string, body?: () => unknown, whenDone = false): Case[] {
  const url = (how: Parameters<typeof newProject>[0]) => () => {
    const made: Made = newProject(how);
    const part = route.includes("/take") || route.includes("/done") ? made.free : made.his;
    return route.split(" ")[1]!.replace(":id", String(made.project)).replace(":sid", String(part)).replace(":cid", String(made.comment));
  };
  const [visitor, , , ...staff] = expect.trim().split(/\s+/);
  return [
    { route, expect, body, url: url({}) },
    { route, expect: [visitor, 404, 404, ...staff].join(" "), body, url: url({ hidden: true }) },
    { route, expect: whenDone ? expect : expect.replaceAll("200", "409"), body, url: url({ done: true }) },
  ];
}
/** One route of an idea or a plan, as it is in this state. */
const ofProposal = (route: string, kind: ProposalKind, state: Decided, expect: string, body?: () => unknown): Case => ({
  route,
  expect,
  body,
  url: () => {
    t.p.ctx.db.prepare("UPDATE projects SET done_at = created_at WHERE done_at IS NULL").run(); // the others in the table fill the board
    const made = newProposal(kind, state);
    return route.split(" ")[1]!.replace(":id", String(made.proposal)).replace(":cid", String(made.comment));
  },
});
/** Of what newProposal makes. */
const version = (kind: ProposalKind) => versionOf({ title: "Table", why: "Useful", what: kind === "plan" ? "All of it" : "", software: null, pictures: [] });
const approval = () => ({ name: "Table", about: "", column: "later", version: version("idea") });
const ON_IT = "   401 403 403 403 200 200 200 200";
const LEAD = "    401 403 403 403 403 403 200 200";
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
  { route: "PATCH /api/tickets/:id", expect: TICKET_STAFF, body: () => ({ softwareId: newSoftware() }) },
  { route: "PATCH /api/tickets/:id", expect: TICKET_STAFF.replaceAll("200", "409"), body: () => ({ softwareId: null }), state: "done" },
  { route: "PATCH /api/tickets/:id", expect: TICKET_LEAD, body: () => ({ urgent: true }) },
  { route: "PATCH /api/tickets/:id", expect: TICKET_LEAD, body: () => ({ status: "waiting", categoryId: 2, urgent: true }) },
  { route: "POST /api/tickets/:id/close", expect: READER },
  { route: "POST /api/tickets/:id/close", expect: READER.replaceAll("200", "409"), state: "done" },
  { route: "POST /api/tickets/:id/reopen", expect: READER, body: () => text, state: "done" },
  { route: "POST /api/tickets/:id/reopen", expect: READER.replaceAll("200", "409"), body: () => text },
  { route: "DELETE /api/tickets/:id", expect: "401 403 404 403 403 403 403 200" },
  { route: "DELETE /api/tickets/:id", expect: "401 403 404 403 403 403 403 200", state: "done" },

  { route: "GET /api/handbook", expect: STAFF },
  { route: "GET /api/handbook/search", expect: STAFF, url: () => "/api/handbook/search?q=press" },
  { route: "GET /api/handbook/articles/:id", expect: STAFF, url: () => `/api/handbook/articles/${newArticle().article}` },
  { route: "GET /api/handbook/articles/:id", expect: STAFF, url: () => `/api/handbook/articles/${newTitle()}` },
  { route: "PATCH /api/handbook/articles/:id", expect: STAFF, url: () => `/api/handbook/articles/${newArticle().article}`, body: () => ({ archived: true }) },
  { route: "DELETE /api/handbook/articles/:id", expect: ADMIN, url: () => `/api/handbook/articles/${newArticle().article}` },
  { route: "POST /api/handbook/to-write", expect: STAFF.replaceAll("200", "201"), body: () => ({ title: `Missed ${Math.random()}` }) },
  { route: "DELETE /api/handbook/to-write/:id", expect: STAFF, url: () => `/api/handbook/to-write/${newTitle()}` },
  { route: "POST /api/handbook/articles/:id/checks", expect: STAFF, url: () => `/api/handbook/articles/${newArticle().article}/checks`, body: () => ({ problem: "No light" }) },
  { route: "PATCH /api/handbook/checks/:id", expect: STAFF, url: () => `/api/handbook/checks/${newArticle().check}`, body: () => ({ repaired: true }) },
  { route: "DELETE /api/handbook/checks/:id", expect: "401 403 403 200 403 403 403 200", url: () => `/api/handbook/checks/${newArticle().check}` },
  { route: "GET /api/handbook/articles/:id/versions", expect: STAFF, url: () => `/api/handbook/articles/${newArticle().article}/versions` },
  { route: "GET /api/handbook/versions/:id", expect: STAFF, url: () => `/api/handbook/versions/${newArticle().version}` },
  { route: "POST /api/handbook/versions/:id/putback", expect: STAFF, url: () => `/api/handbook/versions/${newArticle().version}/putback`, body: () => ({ baseVersionId: newest() }) },
  { route: "DELETE /api/handbook/versions/:id/earlier", expect: ADMIN, url: () => `/api/handbook/versions/${newArticle().newest}/earlier` },
  { route: "POST /api/handbook/drafts", expect: STAFF.replaceAll("200", "201"), body: () => fields({ title: `New ${Math.random()}` }) },
  { route: "GET /api/handbook/drafts/:id", expect: OWN_DRAFT, url: () => `/api/handbook/drafts/${newArticle().draft}` },
  { route: "PUT /api/handbook/drafts/:id", expect: OWN_DRAFT, url: () => `/api/handbook/drafts/${newArticle().draft}`, body: () => ({ savedAt: savedAt(), title: "Mine" }) },
  { route: "DELETE /api/handbook/drafts/:id", expect: OWN_DRAFT, url: () => `/api/handbook/drafts/${newArticle().draft}` },
  { route: "POST /api/handbook/drafts/:id/publish", expect: OWN_DRAFT, url: () => `/api/handbook/drafts/${newArticle().draft}/publish`, body: () => ({ savedAt: savedAt() }) },
  { route: "GET /api/attachments/:id", expect: STAFF.replaceAll("403", "404"), url: () => `/api/attachments/${pictures.article}` },
  { route: "GET /api/attachments/:id/small", expect: STAFF.replaceAll("403", "404"), url: () => `/api/attachments/${pictures.article}/small` },
  { route: "DELETE /api/attachments/:id", expect: STAFF.replaceAll("403", "404").replaceAll("200", "403"), url: () => `/api/attachments/${pictures.article}` },
  { route: "PUT /api/attachments/:id/small", expect: STAFF.replaceAll("403", "404").replaceAll("200", "403"), url: () => `/api/attachments/${pictures.article}/small`, body: () => jpeg() },
  { route: "GET /api/attachments/:id", expect: OWN_DRAFT.replaceAll("403", "404"), url: () => `/api/attachments/${pictures.draft}` },

  { route: "GET /api/links", expect: STAFF },
  { route: "POST /api/links", expect: STAFF.replaceAll("200", "201"), body: () => ({ categoryId: 1, name: `Player ${Math.random()}`, url: "https://player.example.com" }) },
  { route: "PUT /api/links/:id", expect: STAFF, url: () => `/api/links/${newLink()}`, body: () => ({ name: "Radio" }) },
  { route: "DELETE /api/links/:id", expect: ADMIN, url: () => `/api/links/${newLink()}` },

  { route: "GET /api/projects", expect: EVERYBODY },
  { route: "GET /api/projects/done", expect: EVERYBODY },
  { route: "GET /api/projects/counts", expect: EVERYBODY },
  { route: "POST /api/projects", expect: LEAD.replaceAll("200", "201"), body: () => ({ name: `New ${Math.random()}`, column: "now", hidden: true }) },
  ...ofProject("GET /api/projects/:id", EVERYBODY, undefined, true),
  ...ofProject("PATCH /api/projects/:id", LEAD, () => ({ name: "Other" })),
  ...ofProject("PUT /api/projects/:id/place", LEAD, () => ({ column: "later", after: null }), true), // done meanwhile: just the board
  ...ofProject("PUT /api/projects/:id/days", LEAD, () => ({ start: "2027-01-01", end: "2027-01-02", along: true })),
  ...ofProject("PUT /api/projects/:id/done", LEAD, () => ({ done: true }), true),
  ...ofProject("PUT /api/projects/:id/done", LEAD, () => ({ done: false }), true),
  ...ofProject("DELETE /api/projects/:id", ADMIN, undefined, true),
  ...ofProject("PUT /api/projects/:id/vote", EVERYBODY, () => ({ on: true })),
  ...ofProject("POST /api/projects/:id/comments", EVERYBODY, () => text, true),
  ...ofProject("DELETE /api/projects/:id/comments/:cid", "401 200 403 403 403 403 403 200", undefined, true),
  ...ofProject("POST /api/projects/:id/leave", STAFF), // who is not on it pressed twice
  ...ofProject("POST /api/projects/:id/subtasks", ON_IT, () => ({ name: "Lights" })),
  ...ofProject("PATCH /api/projects/:id/subtasks/:sid", ON_IT, () => ({ name: "Lights", personId: id.assignee })),
  ...ofProject("PATCH /api/projects/:id/subtasks/:sid", LEAD, () => ({ personId: id.fixer })).slice(0, 2), // of a finished one the refusal comes before what they sent is read
  ...ofProject("PUT /api/projects/:id/subtasks/:sid/done", STAFF, () => ({ done: true })),
  ...ofProject("POST /api/projects/:id/subtasks/:sid/take", STAFF),
  ...ofProject("PUT /api/projects/:id/subtasks/:sid/place", ON_IT, () => ({ after: null })),
  ...ofProject("DELETE /api/projects/:id/subtasks/:sid", ON_IT),

  { route: "GET /api/software", expect: EVERYBODY },
  { route: "POST /api/software", expect: STAFF.replaceAll("200", "201"), body: () => ({ name: `Player ${Math.random()}`, about: "", icon: "app", url: "", categoryId: null }) },
  { route: "PATCH /api/software/:id", expect: STAFF, url: () => `/api/software/${newSoftware()}`, body: () => ({ archived: true }) },
  { route: "DELETE /api/software/:id", expect: ADMIN, url: () => `/api/software/${newSoftware()}` },

  { route: "GET /api/proposals", expect: EVERYBODY },
  { route: "GET /api/proposals/decided", expect: EVERYBODY },
  { route: "GET /api/proposals/counts", expect: EVERYBODY },
  { route: "POST /api/proposals", expect: EVERYBODY.replaceAll("200", "201"), body: () => ({ kind: "idea", title: `New ${Math.random()}`, why: "Useful" }) },
  { route: "POST /api/proposals", expect: STAFF.replaceAll("200", "201"), body: () => ({ kind: "plan", title: `New ${Math.random()}`, why: "Useful", what: "All of it" }) },
  ofProposal("GET /api/proposals/:id", "idea", "open", EVERYBODY),
  ofProposal("GET /api/proposals/:id", "plan", "declined", EVERYBODY),
  ofProposal("PATCH /api/proposals/:id", "idea", "open", "401 200 403 403 403 403 403 403", () => ({ title: "Other" })),
  ofProposal("PATCH /api/proposals/:id", "idea", "approved", "401 409 403 403 403 403 403 403", () => ({ title: "Other" })),
  ofProposal("PATCH /api/proposals/:id", "plan", "open", "401 403 403 200 403 403 200 200", () => ({ title: "Other" })),
  ofProposal("PATCH /api/proposals/:id", "plan", "declined", "401 403 403 409 403 403 409 409", () => ({ title: "Other" })),
  ofProposal("PUT /api/proposals/:id/vote", "idea", "open", EVERYBODY, () => ({ vote: "down" })),
  ofProposal("PUT /api/proposals/:id/vote", "plan", "open", EVERYBODY, () => ({ vote: "up" })),
  ofProposal("PUT /api/proposals/:id/vote", "idea", "approved", EVERYBODY.replaceAll("200", "409"), () => ({ vote: "up" })),
  ofProposal("POST /api/proposals/:id/comments", "idea", "open", EVERYBODY, () => text),
  ofProposal("POST /api/proposals/:id/comments", "plan", "approved", EVERYBODY, () => text),
  ofProposal("DELETE /api/proposals/:id/comments/:cid", "idea", "declined", "401 200 403 403 403 403 403 200"),
  ofProposal("POST /api/proposals/:id/approve", "idea", "open", LEAD, approval),
  ofProposal("POST /api/proposals/:id/approve", "idea", "approved", LEAD, approval),
  ofProposal("POST /api/proposals/:id/approve", "plan", "declined", LEAD.replaceAll("200", "409"), approval),
  ofProposal("POST /api/proposals/:id/decline", "plan", "open", LEAD, () => ({ answer: "Not now", version: version("plan") })),
  ofProposal("POST /api/proposals/:id/decline", "idea", "declined", LEAD, () => ({ answer: "Not now", version: version("plan") })),
  ofProposal("POST /api/proposals/:id/decline", "idea", "approved", LEAD.replaceAll("200", "409"), () => ({ answer: "Not now", version: version("idea") })),
  ofProposal("POST /api/proposals/:id/reopen", "idea", "declined", LEAD),
  ofProposal("POST /api/proposals/:id/reopen", "idea", "approved", LEAD.replaceAll("200", "409")),
  ofProposal("DELETE /api/proposals/:id", "idea", "open", "401 200 403 403 403 403 403 200"),
  ofProposal("DELETE /api/proposals/:id", "plan", "open", "401 403 403 200 403 403 403 200"),
  ofProposal("DELETE /api/proposals/:id", "idea", "approved", "401 409 403 403 403 403 403 200"),
  { route: "GET /api/attachments/:id", expect: EVERYBODY, url: () => `/api/attachments/${pictures.idea}` },
  { route: "GET /api/attachments/:id/small", expect: EVERYBODY, url: () => `/api/attachments/${pictures.idea}/small` },
  { route: "DELETE /api/attachments/:id", expect: EVERYBODY.replaceAll("200", "403"), url: () => `/api/attachments/${pictures.idea}` },
  { route: "PUT /api/attachments/:id/small", expect: EVERYBODY.replaceAll("200", "403"), url: () => `/api/attachments/${pictures.idea}/small`, body: () => jpeg() },

  { route: "POST /api/settings/handbook/categories", expect: ADMIN, body: () => ({ names: [{ en: `Name ${Math.random()}` }] }) },
  { route: "PUT /api/settings/handbook/categories/order", expect: ADMIN, body: () => ({ ids: allMainCategories() }) },
  { route: "PUT /api/settings/handbook/categories/:id", expect: ADMIN, url: () => `/api/settings/handbook/categories/${newMainCategory()}`, body: () => ({ name: { en: `Name ${Math.random()}` } }) },
  { route: "DELETE /api/settings/handbook/categories/:id", expect: ADMIN, url: () => `/api/settings/handbook/categories/${newMainCategory()}` },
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

test("a hidden project answers the same as one that does not exist, whatever you send", async () => {
  const routes = CASES.filter((c) => c.route.includes("/api/projects/:id"));
  for (const { route, body } of routes) {
    const [method, path] = route.split(" ") as [string, string];
    const made = newProject({ hidden: true });
    const url = (project: number, part: number) => path.replace(":id", String(project)).replace(/:[sc]id/, String(part));
    for (const send of [body?.(), {}, { nonsense: 1 }, undefined]) {
      const answers = [];
      for (const address of [url(made.project, made.free), url(made.project, made.ticket), url(made.project, made.comment), url(999_999, 1)]) {
        const { status, headers, body: got } = await people.customer(method, address, send);
        const { date: _, ...rest } = headers;
        answers.push({ status, got, rest });
      }
      assert.deepEqual([answers[3]!.status, answers[3]!.got], [404, { error: "not_found", message: "not_found" }], route);
      for (const a of answers) assert.deepEqual(a, answers[3], route);
    }
  }
  for (const odd of ["0", "-1", "1.5", "abc", "1e999", "%00"]) await refused(people.admin("GET", `/api/projects/${odd}`), 404, "not_found");
});

test("somebody without a role gets the same answer for a subtask with a ticket, without one, and one that is not there", async () => {
  const made = newProject();
  for (const [method, path, body] of [["PUT", "/done", { done: true }], ["POST", "/take"], ["PATCH", "", { personId: null }], ["DELETE", ""]] as const) {
    for (const sid of [made.free, made.ticket, 999_999]) await refused(people.customer(method, `/api/projects/${made.project}/subtasks/${sid}${path}`, body), 403, "forbidden");
  }
});

test("`can` of a project says exactly what the routes allow", async () => {
  const tries: Record<string, [method: string, path: string, body?: unknown]> = {
    vote: ["PUT", "/vote", { on: true }],
    tick: ["PUT", "/subtasks/:sid/done", { done: true }],
    change: ["POST", "/subtasks", { name: "Lights" }],
    lead: ["PATCH", "", { name: "Other" }],
    erase: ["DELETE", ""],
  };
  for (const how of [{}, { hidden: true }, { done: true }]) {
    for (const who of WHO.filter((w) => w !== "visitor" && !("hidden" in how && ["customer", "other"].includes(w)))) {
      const at = newProject(how);
      const { can } = await ok<Project>(people[who]("GET", `/api/projects/${at.project}`));
      assert.deepEqual(Object.keys(can).sort(), [...Object.keys(tries), "leave"].sort());
      assert.equal(can.leave, !("done" in how) && ["helper", "assignee"].includes(who), who);
      for (const [action, [method, path, body]] of Object.entries(tries)) {
        const made = newProject(how);
        const { status } = await people[who](method, `/api/projects/${made.project}${path.replace(":sid", String(made.free))}`, body);
        // A lead stays a lead of what is finished: that is who can bring it back.
        if (action === "lead" && "done" in how) assert.equal(status, can.lead ? 409 : 403);
        else assert.equal(status === 200, can[action as keyof typeof can], `${action} as ${who} ${JSON.stringify(how)}: ${status}`);
      }
    }
  }
});

test("`can` of an idea or a plan says exactly what the routes allow", async () => {
  const tries: Record<string, [method: string, path: string, body?: unknown]> = {
    vote: ["PUT", "/vote", { vote: "up" }],
    change: ["PATCH", "", { title: "Other" }],
    decide: ["POST", "/reopen"],
    remove: ["DELETE", ""],
  };
  for (const kind of ["idea", "plan"] as const) {
    for (const state of ["open", "declined"] as const) {
      for (const who of WHO.filter((w) => w !== "visitor")) {
        const { can } = await ok<Proposal>(people[who]("GET", `/api/proposals/${newProposal(kind, state).proposal}`));
        assert.deepEqual(Object.keys(can).sort(), [...Object.keys(tries), "erase"].sort());
        assert.equal(can.erase, who === "admin");
        for (const [action, [method, path, body]] of Object.entries(tries)) {
          const { status } = await people[who](method, `/api/proposals/${newProposal(kind, state).proposal}${path}`, body);
          assert.equal(status === 200, can[action as keyof typeof can], `${action} as ${who}, ${state} ${kind}: ${status}`);
        }
      }
    }
  }
  for (const odd of ["0", "-1", "1.5", "abc", "1e999", "%00"]) await refused(people.admin("GET", `/api/proposals/${odd}`), 404, "not_found");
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

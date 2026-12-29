/** What people do with ideas and plans, by story. Who may do what is in access.test.ts, the mail in proposals-mail.test.ts. */
import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { AttachmentStore } from "../server/attachments.ts";
import type { Project } from "../shared/projects/contract.ts";
import type { Proposal } from "../shared/software/contract.ts";
import { addCategories, doc, fields, image, p, written } from "./handbook-world.ts";
import { ok, png, refused, report, somebody, startRond, upload, uploadSmall, type Somebody, type TestPlatform } from "./helpers.ts";
import { addSoftware, approve, at, decline, edit, idea, list, news, plan, read, reopen, say, vote } from "./proposals-world.ts";
import * as projects from "./projects-world.ts";

let t: TestPlatform;
let [jan, eva, fixer, milan, lead, second, admin] = [] as unknown as Somebody[];
test.beforeEach(async () => {
  t = await startRond();
  jan = somebody(t, "jan");
  eva = somebody(t, "eva");
  fixer = somebody(t, "fixer", ["fixer"]);
  milan = somebody(t, "milan", ["fixer"]);
  lead = somebody(t, "lead", ["lead"]);
  second = somebody(t, "second", ["lead"]);
  admin = somebody(t, "boss", ["admin"]);
});
test.afterEach(() => t.stop());

const count = (what: string) => (t.p.ctx.db.prepare(`SELECT COUNT(*) AS n FROM ${what}`).get() as { n: number }).n;
const setRoles = (who: Somebody, roles: string[]) => ok(admin("PUT", `/api/users/${who.id}`, { roles }));
const later = (minutes: number) => {
  for (const table of ["proposals", "proposal_comments", "project_comments"]) t.p.ctx.db.exec(`UPDATE ${table} SET created_at = strftime('%FT%H:%M:%fZ', created_at, '-${minutes} minutes')`);
};
/** So that the next thing that happens has another time. */
const tick = () => new Promise((resolve) => setTimeout(resolve, 2));
const send = (who: Somebody, body: object) => who("POST", "/api/proposals", { kind: "idea", title: "Ask for leave", why: "Now it goes by mail", ...body });
const fillBoard = () => {
  const fill = t.p.ctx.db.prepare("INSERT INTO projects (name, column_name, position, hidden, created_at) VALUES ('x', 'later', 9, 0, '')");
  for (let n = 0; n < 200; n++) fill.run();
};

test("an idea of a volunteer is approved and stands on the board as a project", async () => {
  const { id: softwareId, name, icon } = await addSoftware(fixer);
  const made = await idea(jan, " Ask\nfor leave ", { softwareId, why: "Now it goes by mail\r\nand gets lost\u202e" });
  assert.deepEqual(made, {
    id: made.id, kind: "idea", title: "Ask for leave", why: "Now it goes by mail\nand gets lost", what: "", software: { id: softwareId, name, icon }, author: jan.person, createdAt: made.createdAt,
    picture: null, pictures: [], up: 0, down: 0, mine: null, comments: [], news: false, version: made.version, state: "open", decidedAt: null, answer: "", project: null,
    can: { vote: true, change: true, decide: false, remove: true, erase: false },
  });
  await vote(jan, made.id, "up");
  await vote(eva, made.id, "up");
  await vote(fixer, made.id, "down");
  const approved = await approve(lead, made.id, { answer: "Good idea" });
  const { project } = approved;
  assert.deepEqual([approved.state, approved.answer, project!.name, approved.up, approved.down], ["approved", "Good idea", "Leave", 2, 1]);
  const onBoard = (await projects.list(jan)).at(-1)!;
  assert.deepEqual(
    [onBoard.id, onBoard.name, onBoard.about, onBoard.column, onBoard.hidden, onBoard.votes, onBoard.voted, onBoard.from],
    [project!.id, "Leave", "In the portal", "later", false, 2, true, { id: made.id, kind: "idea", author: jan.person }],
  );
  assert.equal((await projects.read(fixer, project!.id)).voted, false, "not useful is no vote for the project");
  assert.deepEqual((await projects.read(eva, project!.id)).from, onBoard.from);
  assert.deepEqual([await list(jan), (await list(jan, "/decided")).map((x) => x.id)], [[], [made.id]]);

  await ok(admin("DELETE", projects.at(project!.id)));
  const gone = await read(jan, made.id);
  assert.deepEqual([gone.state, gone.project], ["approved", null]);
});

test("a plan comes from staff and has more words; nobody votes against it", async () => {
  await refused(send(jan, { kind: "plan", what: "All of it" }), 403, "forbidden");
  await refused(send(jan, { kind: "plan" }), 403, "forbidden");
  const { id, what } = await plan(fixer);
  assert.equal(what, "Search in what was said");
  await refused(jan("PUT", at(id, "/vote"), { vote: "down" }), 400, "validation_failed");
  assert.deepEqual([(await vote(jan, id, "up")).up, (await vote(jan, id, null)).mine], [1, null]);
  assert.equal((await edit(lead, id, { what: "Only new ones" })).what, "Only new ones");
  await refused(milan("PATCH", at(id), { what: "x" }), 403, "forbidden");
  const { project } = await approve(second, id);
  assert.deepEqual((await projects.read(jan, project!.id)).from, { id, kind: "plan", author: fixer.person });
});

test("what is refused in an idea or a plan", async () => {
  for (const wrong of [{ title: "xx" }, { title: "x".repeat(91) }, { why: " " }, { why: "x".repeat(2001) }, { what: "An idea has none" }, { kind: "wish" }, { state: "approved" }, { attachmentIds: Array(7).fill("a") }]) await refused(send(jan, wrong), 400, "validation_failed");
  for (const wrong of [{ kind: "plan" }, { kind: "plan", what: "" }, { kind: "plan", what: "x".repeat(5001) }]) await refused(send(fixer, wrong), 400, "validation_failed");
  await refused(send(jan, { softwareId: 9 }), 400, "software_unknown");
  const { id, version } = await idea(jan);
  await refused(jan("PATCH", at(id), { what: "x" }), 400, "validation_failed");
  for (const wrong of [{ name: "" }, { about: "x".repeat(501) }, { column: "soon" }, { hidden: true }, { answer: "x".repeat(1001) }]) await refused(lead("POST", at(id, "/approve"), { name: "Leave", about: "", column: "now", version, ...wrong }), 400, "validation_failed");
  for (const answer of [undefined, " ", "x".repeat(1001)]) await refused(lead("POST", at(id, "/decline"), { answer, version }), 400, "validation_failed");
  assert.deepEqual([count("proposals"), count("projects"), (await read(jan, id)).state], [1, 0, "open"]);
});

test("the same idea again is one, for ten minutes and while it is open; at most ten in an hour", async () => {
  const { id } = await idea(jan);
  assert.equal((await ok<Proposal>(send(jan, {}))).id, id);
  assert.notEqual((await ok<Proposal>(send(eva, {}), 201)).id, id, "somebody else");
  await decline(lead, id);
  const again = await ok<Proposal>(send(jan, {}), 201);
  later(11);
  assert.notEqual((await ok<Proposal>(send(jan, {}), 201)).id, again.id);
  for (let n = 0; n < 7; n++) await idea(jan, `Number ${n}`);
  await refused(send(jan, { title: "One more" }), 429, "too_many_ideas");
  assert.equal((await ok<Proposal>(send(jan, { title: "Number 6" }))).title, "Number 6", "that one is in already");
  for (let n = 0; n < 11; n++) await idea(fixer, `Number ${n}`);
  later(60);
  await idea(jan, "One more");
});

test("changing: only what was sent, until it is decided", async () => {
  const software = await addSoftware(fixer);
  const { id } = await idea(jan, "Leave", { softwareId: software.id });
  await ok(fixer("PATCH", `/api/software/${software.id}`, { archived: true }));
  const changed = await edit(jan, id, { title: "Ask for leave", softwareId: software.id });
  assert.deepEqual([changed.title, changed.why, changed.software!.name], ["Ask for leave", "Now it goes by mail", "Player"]);
  assert.equal((await edit(jan, id, { softwareId: null })).software, null);
  await refused(jan("PATCH", at(id), { softwareId: software.id }), 400, "software_unknown");
  await decline(lead, id);
  await refused(jan("PATCH", at(id), { title: "Other" }), 409, "proposal_decided");
  await refused(jan("PUT", at(id, "/vote"), { vote: "up" }), 409, "proposal_decided");
  await refused(jan("DELETE", at(id)), 409, "proposal_decided");
  await say(jan, id, "Next year then?");
  await reopen(lead, id);
  assert.deepEqual([(await edit(jan, id, { title: "Other" })).title, (await read(jan, id)).answer], ["Other", ""]);
  await ok(jan("DELETE", at(id)));
  await refused(jan("GET", at(id)), 404, "not_found");
});

test("two leads at the same moment: one project, and whoever is second sees what was decided", async () => {
  const { id, version } = await idea(jan);
  const answers = await Promise.all([lead, second].map((who, n) => who("POST", at(id, "/approve"), { name: `Name ${n}`, about: "", column: "now", version })));
  assert.deepEqual(answers.map((a) => [a.status, a.body.project]), [[200, { id: 1, name: "Name 0" }], [200, { id: 1, name: "Name 0" }]]);
  assert.equal(count("projects"), 1);
  await refused(second("POST", at(id, "/decline"), { answer: "No", version }), 409, "proposal_decided");
  await refused(second("POST", at(id, "/reopen")), 409, "proposal_decided");

  const other = await idea(jan, "Free coffee");
  await decline(lead, other.id, "No room");
  assert.equal((await decline(second, other.id, "Too warm")).answer, "No room");
  await refused(second("POST", at(other.id, "/approve"), { name: "Coffee", about: "", column: "now", version: other.version }), 409, "proposal_decided");
  assert.equal(count("projects"), 1);
  for (const _ of [1, 2]) assert.equal((await reopen(second, other.id)).state, "open");
  assert.equal((await approve(second, other.id)).state, "approved");
});

test("a project with the same name of the same lead is another one", async () => {
  const wanted = { name: "Leave", column: "later", hidden: false };
  const byHand = await ok<Project>(lead("POST", "/api/projects", wanted), 201);
  const [first, next] = [await idea(jan), await idea(eva)];
  const made = [(await approve(lead, first.id)).project!.id, (await approve(lead, next.id)).project!.id];
  assert.equal(new Set([byHand.id, ...made]).size, 3);
  assert.equal((await ok<Project>(lead("POST", "/api/projects", wanted))).id, byHand.id, "that call came in twice");
  await ok(admin("DELETE", projects.at(byHand.id)));
  assert.ok(![byHand.id, ...made].includes((await ok<Project>(lead("POST", "/api/projects", wanted), 201)).id));
});

test("a full board: nothing is decided, and it can be approved when there is room", async () => {
  const { id, version } = await idea(jan);
  await vote(eva, id, "up");
  const before = await read(jan, id);
  fillBoard();
  await refused(lead("POST", at(id, "/approve"), { name: "Leave", about: "", column: "now", answer: "Yes", version }), 409, "too_many_projects");
  assert.deepEqual([await read(jan, id), count("projects"), count("project_votes")], [before, 200, 0]);
  t.p.ctx.db.exec("DELETE FROM projects WHERE id = 1");
  assert.equal((await approve(lead, id)).project!.name, "Leave");
});

test("nobody decides about words or pictures that they did not see", async () => {
  const { id } = await idea(jan);
  const { version } = await read(lead, id);
  assert.match(version, /^[0-9a-f]{64}$/, "all of it, so nobody can find two texts with the same one");
  await vote(jan, id, "up");
  await say(jan, id, "Please");
  assert.equal((await read(lead, id)).version, version, "a vote and a comment change nothing about it");
  const decide = (seen: string) => [lead("POST", at(id, "/approve"), { name: "Leave", about: "", column: "now", version: seen }), lead("POST", at(id, "/decline"), { answer: "No", version: seen })];
  for (const other of [{ title: "Coffee" }, { why: "For free" }, { attachmentIds: [await upload(jan)] }]) {
    const before = (await read(lead, id)).version;
    await edit(jan, id, other);
    for (const answer of decide(before)) await refused(answer, 409, "proposal_changed");
  }
  assert.deepEqual([(await read(jan, id)).state, (await projects.list(lead)).some((p) => p.name === "Leave")], ["open", false]);
});

test("a project that was hidden later: only staff sees what it became, and nothing tells the others", async () => {
  const [hidden, deleted] = [await idea(jan, "One"), await idea(jan, "Two")];
  for (const { id } of [hidden, deleted]) await approve(lead, id);
  const { project } = await read(lead, hidden.id);
  await projects.edit(lead, project!.id, { hidden: true });
  await ok(admin("DELETE", projects.at((await read(lead, deleted.id)).project!.id)));
  const [one, two] = [await read(jan, hidden.id), await read(jan, deleted.id)];
  const same = ({ id: _, title: __, version: _____, createdAt: ___, decidedAt: ____, ...rest }: Proposal) => rest;
  assert.deepEqual(same(one), same(two));
  assert.equal(one.project, null);
  for (const which of ["", "/decided"]) assert.doesNotMatch(JSON.stringify(await list(eva, which)), /Leave/);
  await refused(jan("GET", projects.at(project!.id)), 404, "not_found");
  assert.deepEqual((await read(milan, hidden.id)).project, project);
  assert.deepEqual((await projects.read(milan, project!.id)).from, { id: hidden.id, kind: "idea", author: jan.person });
});

test("open ones newest first; of what was decided the last twenty, the last one first", async () => {
  const made = [];
  for (let n = 0; n < 22; n++) made.push((await idea(fixer, `Number ${n}`)).id);
  assert.deepEqual((await list(jan)).map((x) => x.id), [...made].reverse());
  for (const id of made) {
    await decline(lead, id);
    await tick();
  }
  assert.deepEqual([await list(jan), (await list(jan, "/decided")).map((x) => x.id)], [[], made.slice(2).reverse()]);
});

/** What really goes into the log from now on, also the lines that Fastify writes by itself. */
function realLog() {
  const lines: Record<string, unknown>[] = [];
  const log = t.p.ctx.log as unknown as Record<symbol, unknown> & { level: string };
  const stream = Object.getOwnPropertySymbols(log).find((s) => s.description === "pino.stream")!;
  log[stream] = { write: (line: string) => lines.push(JSON.parse(line)) };
  log.level = "info";
  return lines;
}
test("nobody can find out who voted: not in an answer, not in the log, also not with another way to write the address", async () => {
  const lines = realLog();
  const { id } = await idea(jan);
  lines.length = 0;
  for (const [path, body] of [["/vote", { vote: "down" }], ["/%76ote", { vote: "up" }], ["/vote?from=me", { vote: "up" }], ["/vote", { vote: "maybe" }]] as const) await eva("PUT", at(id, path), body);
  assert.deepEqual(lines.map((l) => ["user" in l, "req" in l, l.status]), [200, 200, 200, 400].map((status) => [false, false, status]), "no name, and no address of the browser");
  assert.doesNotMatch(JSON.stringify(lines), /eva/);
  for (const who of [jan, fixer, lead, admin]) assert.doesNotMatch(JSON.stringify([await read(who, id), await list(who)]), /eva/);
  assert.equal((await read(admin, id)).up, 1);
  lines.length = 0;
  const { project } = await approve(lead, id);
  assert.ok(lines.some((l) => "req" in l) && lines.some((l) => l.user === lead.id), "every other change has both");
  lines.length = 0;
  await ok(eva("PUT", projects.at(project!.id, "/%76ote"), { on: false }));
  assert.deepEqual(lines.map((l) => ["user" in l, "req" in l, l.status]), [[false, false, 200]]);
  assert.doesNotMatch(JSON.stringify([await projects.read(admin, project!.id), lines]), /eva/);
});

test("comments: the same words are one, sixty an hour together with those of projects", async () => {
  const { id } = await idea(jan);
  for (const _ of [1, 2]) assert.equal((await say(eva, id, "Yes please")).comments.length, 1);
  const { comments } = await say(jan, id, "Who else?");
  assert.deepEqual(comments.map((c) => [c.author, c.body, "staffOnly" in c]), [[eva.person, "Yes please", false], [jan.person, "Who else?", false]]);
  assert.equal((await say(eva, id, "Yes please")).comments.length, 3);
  const erased = await ok<Proposal>(admin("DELETE", at(id, `/comments/${comments[0]!.id}`)));
  assert.equal(erased.comments.length, 2);
  await ok(jan("DELETE", at(id, `/comments/${comments[0]!.id}`))); // gone already

  const project = await projects.add(lead);
  for (let n = 0; n < 59; n++) await (n % 2 ? projects.say(eva, project.id, `Word ${n}`) : say(eva, id, `Word ${n}`));
  await refused(eva("POST", at(id, "/comments"), { body: "One more" }), 429, "too_many_messages");
  await refused(eva("POST", projects.at(project.id, "/comments"), { body: "One more" }), 429, "too_many_messages");
  for (let n = 0; n < 61; n++) await say(fixer, id, `Word ${n}`);
  later(61);
  await say(eva, id, "One more");
});

test("a comment is only found in its own idea", async () => {
  const [one, two] = [await idea(jan), await idea(eva)];
  const { comments } = await say(jan, one.id, "Hello");
  await ok(jan("DELETE", at(two.id, `/comments/${comments[0]!.id}`)));
  assert.equal((await read(jan, one.id)).comments.length, 1);
});

test("news: for its author, for who wrote in it, and an idea that a lead did not open yet", async () => {
  const all = async () => Promise.all([jan, eva, fixer, lead, second].map(news));
  const { id } = await idea(jan);
  await plan(fixer); // a plan waits for nobody
  assert.deepEqual(await all(), [0, 0, 0, 1, 1]);
  await vote(lead, id, "up");
  assert.equal(await news(lead), 1, "a vote is not reading it");
  await read(lead, id);
  await say(eva, id, "Yes please");
  assert.deepEqual(await all(), [1, 0, 0, 0, 1]);
  await read(fixer, id);
  await say(fixer, id, "How often?");
  assert.deepEqual(await all(), [1, 1, 0, 0, 1]);
  assert.equal((await read(jan, id)).news, false);
  await read(eva, id);
  await tick();
  await decline(second, id);
  assert.deepEqual(await all(), [1, 0, 0, 0, 0]);
  assert.equal((await list(jan, "/decided"))[0]!.news, true);
  await tick();
  await read(jan, id);
  assert.equal(await news(jan), 0);
  await tick();
  await reopen(second, id);
  assert.equal(await news(jan), 0);
  await approve(second, id);
  assert.equal(await news(jan), 1);

  const own = await idea(lead, "My own");
  await approve(lead, own.id);
  assert.equal(await news(lead), 0, "decided by themselves");
});

test("seen is only written when there was something new", async () => {
  const { id } = await idea(jan);
  await read(jan, id);
  const seen = () => t.p.ctx.db.prepare("SELECT * FROM proposal_seen").all();
  const before = seen();
  await tick();
  await read(jan, id);
  assert.deepEqual(seen(), before);
  await say(eva, id, "Yes");
  await read(jan, id);
  assert.notDeepEqual(seen(), before);
});

test("whoever loses their role cannot change their plan any more, and an account that is deleted leaves what it sent in", async () => {
  const { id } = await plan(fixer);
  await vote(fixer, id, "up");
  await say(fixer, id, "Vote for it");
  await setRoles(fixer, []);
  const again = somebody(t, "fixer2"); // a change of roles ends the session
  assert.equal(again.person.name, "fixer2");
  const { db } = t.p.ctx;
  db.prepare("UPDATE proposals SET author_id = ? WHERE id = ?").run(again.id, id);
  const { can } = await read(again, id);
  assert.deepEqual([can.change, can.remove], [false, true]);
  await refused(again("PATCH", at(id), { title: "Other" }), 403, "forbidden");
  db.prepare("UPDATE proposals SET author_id = ? WHERE id = ?").run(fixer.id, id);

  const approved = await approve(lead, (await idea(eva)).id);
  await ok(admin("DELETE", `/api/users/${fixer.id}`));
  await ok(admin("DELETE", `/api/users/${eva.id}`));
  await ok(admin("DELETE", `/api/users/${lead.id}`));
  const left = await read(jan, id);
  assert.deepEqual([left.author, left.up, left.comments.map((c) => c.author), left.can.change], [null, 0, [null], false]);
  assert.equal((await projects.read(jan, approved.project!.id)).from!.author, null);
  assert.equal((await read(jan, approved.id)).state, "approved");
  assert.equal((await edit(second, id, { title: "Goes on" })).title, "Goes on");
});

// ---- pictures ----------------------------------------------------------------

const folder = () => join(t.p.ctx.config.dataDir, "attachments");
/** What is there, in the database and on the disk. */
const there = (...ids: string[]) => {
  const rows = (t.p.ctx.db.prepare("SELECT id FROM attachments").all() as { id: string }[]).map((r) => r.id);
  assert.deepEqual(readdirSync(folder()).filter((name) => !name.endsWith(".small")).sort(), rows.sort());
  return ids.map((id) => rows.includes(id));
};
const pictureIds = ({ pictures }: Proposal) => pictures.map((one) => one.id);

test("pictures: in the order that was sent, for everybody who signs in, and nobody can change one any more", async () => {
  const [one, two] = [await upload(jan, png(), "one.png"), await upload(jan, png(800, 600), "two.png")];
  await uploadSmall(jan, one);
  await refused(eva("GET", `/api/attachments/${one}`), 404, "not_found");
  const { id, pictures, picture } = await idea(jan, "Leave", { attachmentIds: [two, one] });
  assert.deepEqual(pictures, [{ id: two, name: "two.png", width: 800, height: 600 }, { id: one, name: "one.png", width: 640, height: 480 }]);
  assert.deepEqual([picture, (await list(eva))[0]!.picture], [pictures[0], pictures[0]]);
  for (const path of [`/api/attachments/${one}`, `/api/attachments/${one}/small`, `/api/attachments/${two}/small`]) assert.equal((await eva("GET", path)).status, 200);
  assert.equal((await t.p.server.inject({ method: "GET", url: `/api/attachments/${one}` })).statusCode, 401);
  await refused(jan("DELETE", `/api/attachments/${one}`), 403, "forbidden");
  await refused(uploadSmall(jan, two), 403, "forbidden");

  const three = await upload(jan);
  const changed = await edit(jan, id, { attachmentIds: [one, three] });
  assert.deepEqual([pictureIds(changed), changed.picture!.id, there(one, two, three)], [[one, three], one, [true, false, true]]);
  await refused(eva("GET", `/api/attachments/${two}`), 404, "not_found");
  assert.deepEqual(pictureIds(await edit(jan, id, { title: "Without a word about pictures" })), [one, three]);
  assert.deepEqual([(await edit(jan, id, { attachmentIds: [] })).pictures, there(one, three), existsSync(join(folder(), `${one}.small`))], [[], [false, false], false]);
});

test("only free pictures of yourself, or what is in it already; when one is wrong nothing changes, also not on the disk", async () => {
  addCategories(t, "Studio");
  const [inTicket, inArticle, inIdea, ofEva, mine, kept] = [await upload(fixer), await upload(fixer), await upload(fixer), await upload(eva), await upload(fixer), await upload(fixer)];
  await report(fixer, { attachmentIds: [inTicket] });
  await written(fixer, { doc: doc(p("Look"), image(inArticle)) });
  await idea(fixer, "Other", { attachmentIds: [inIdea] });
  const file = "f".repeat(32);
  t.p.ctx.db.prepare("INSERT INTO attachments (id, name, type, size, width, height, uploader_id, created_at) VALUES (?, 'manual.pdf', 'file', 1, 0, 0, ?, ?)").run(file, fixer.id, new Date().toISOString());
  const { id } = await plan(fixer, "Search", { attachmentIds: [kept] });
  const before = await read(fixer, id);
  for (const wrong of [inTicket, inArticle, inIdea, ofEva, file, "0".repeat(32), mine]) {
    const attachmentIds = [mine, wrong]; // the last one: the same twice
    await refused(send(fixer, { attachmentIds }), 400, "attachment_unknown");
    await refused(fixer("PATCH", at(id), { title: "Changed", attachmentIds }), 400, "attachment_unknown");
  }
  t.p.ctx.db.prepare("DELETE FROM attachments WHERE id = ?").run(file);
  assert.deepEqual([await read(fixer, id), count("proposals"), there(kept, mine)], [before, 2, [true, true]]);

  // A lead changes the plan of somebody else: his picture stays, and one of the lead comes with it.
  const ofLead = await upload(lead);
  assert.deepEqual(pictureIds(await edit(lead, id, { attachmentIds: [ofLead, kept] })), [ofLead, kept]);

  // The other way round: it does not get into a ticket or an article, not even of who sent it.
  await refused(fixer("POST", "/api/tickets", { categoryId: 1, title: "No sound", body: "x", attachmentIds: [kept] }), 400, "attachment_unknown");
  assert.equal((await fixer("POST", "/api/handbook/drafts", fields({ title: "Other", doc: doc(p("Look"), image(kept)) }))).status, 400);
});

test("a transaction that fails after a picture was taken out leaves the file", async () => {
  const picture = await upload(jan);
  const { id } = await idea(jan, "Leave", { attachmentIds: [picture] });
  t.p.ctx.db.exec("CREATE TRIGGER fails AFTER DELETE ON attachments BEGIN SELECT RAISE(ABORT, 'the disk is full'); END");
  assert.equal((await jan("PATCH", at(id), { attachmentIds: [] })).status, 500);
  assert.equal((await jan("DELETE", at(id))).status, 500);
  t.p.ctx.db.exec("DROP TRIGGER fails");
  assert.deepEqual([pictureIds(await read(jan, id)), there(picture)], [[picture], [true]]);
});

test("the hourly clean-up leaves them, they do not count as unused, and they go with the idea", async () => {
  const used = [];
  for (let n = 0; n < 6; n++) used.push(await upload(jan));
  const { id } = await idea(jan, "Leave", { attachmentIds: used });
  const loose = await upload(jan);
  for (let n = 0; n < 19; n++) await upload(jan);
  await refused(jan("POST", "/api/attachments", png(), { "content-type": "image/png" }), 429, "too_many_uploads");
  t.p.ctx.db.exec("UPDATE attachments SET created_at = '2020-01-01T00:00:00.000Z'");
  new AttachmentStore(t.p).cleanUp();
  assert.deepEqual([there(loose), count("attachments")], [[false], 6]);
  const { project } = await approve(lead, id);
  await ok(admin("DELETE", at(id)));
  assert.deepEqual([there(), count("attachments"), count("proposal_votes")], [[], 0, 0]);
  assert.equal((await projects.read(jan, project!.id)).from, null, "the project stays");
});

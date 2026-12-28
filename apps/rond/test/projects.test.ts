/** What people do with projects, by story. Who may do what is in access.test.ts, the mail in projects-mail.test.ts. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { SESSION_COOKIE, startSession } from "@rond/platform";
import type { Project, ProjectRow } from "../shared/projects/contract.ts";
import { ok, refused, report, somebody, startRond, type Somebody, type TestPlatform } from "./helpers.ts";
import { add, at, edit, editSubtask, finish, list, news, read, say, sub, subtask } from "./projects-world.ts";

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

const names = (projects: { name: string }[]) => projects.map((p) => p.name);
/** The board as "Now: a b, ...". */
const columns = (projects: ProjectRow[]) => Object.fromEntries((["now", "next", "later"] as const).map((c) => [c, names(projects.filter((p) => p.column === c)).join(" ")]));
const setRoles = async (who: Somebody, roles: string[]) => assert.equal((await admin("PUT", `/api/users/${who.id}`, { roles })).status, 200);
const later = (minutes: number) => t.p.ctx.db.exec(`UPDATE projects SET created_at = strftime('%FT%H:%M:%fZ', created_at, '-${minutes} minutes');
  UPDATE project_comments SET created_at = strftime('%FT%H:%M:%fZ', created_at, '-${minutes} minutes'); UPDATE project_subtasks SET created_at = strftime('%FT%H:%M:%fZ', created_at, '-${minutes} minutes')`);

test("a new project, for everybody, and it stays one when the answer gets lost", async () => {
  const made = await add(lead, "  Studio\n1 ");
  assert.deepEqual(made, {
    id: made.id, name: "Studio 1", about: "", column: "now", hidden: false, doneAt: null, start: null, end: null, people: [], votes: 0, voted: false, news: false, subtasks: [], comments: [], from: null,
    can: { vote: true, tick: true, change: true, lead: true, leave: false, erase: false },
  });
  const wanted = { name: "Studio 1", column: "now", hidden: false };
  assert.equal((await ok<Project>(lead("POST", "/api/projects", wanted))).id, made.id);
  assert.notEqual((await ok<Project>(second("POST", "/api/projects", wanted), 201)).id, made.id, "somebody else");
  later(11);
  assert.notEqual((await ok<Project>(lead("POST", "/api/projects", wanted), 201)).id, made.id);
  await finish(lead, (await add(lead, "Radio")).id);
  await add(lead, "Radio");
  for (const wrong of [{ name: "" }, { name: "x".repeat(91) }, { column: "soon" }, { hidden: undefined }, { position: 1 }]) await refused(lead("POST", "/api/projects", { ...wanted, ...wrong }), 400, "validation_failed");
  assert.equal((await read(jan, made.id)).can.vote, true);
});

test("nothing tells somebody without a role that there is a hidden project", async () => {
  const [open, hidden, other] = [await add(lead, "Open"), await add(lead, "Laptops", { hidden: true }), await add(lead, "Other")];
  await say(jan, open.id, "Good plan");
  const before = JSON.stringify([await list(jan), await list(jan, "/done"), await news(jan)]);
  await subtask(lead, hidden.id);
  await say(lead, hidden.id, "Not yet");
  await ok(fixer("PUT", at(hidden.id, "/vote"), { on: true }));
  await ok(lead("PUT", at(hidden.id, "/place"), { column: "now", after: null }));
  assert.equal(JSON.stringify([await list(jan), await list(jan, "/done"), await news(jan)]), before);
  assert.doesNotMatch(before, /position|ticket|staffOnly|Laptops/);
  await finish(lead, hidden.id);
  assert.equal(JSON.stringify([await list(jan), await list(jan, "/done"), await news(jan)]), before);
  assert.deepEqual([names(await list(jan)), names(await list(fixer, "/done"))], [["Open", "Other"], ["Laptops"]]);

  // He took part in it before it was hidden.
  await edit(lead, other.id, { hidden: false });
  await say(jan, other.id, "Me too");
  await ok(jan("PUT", at(other.id, "/vote"), { on: true }));
  await edit(lead, other.id, { hidden: true });
  await say(lead, other.id, "Between us");
  assert.equal(await news(jan), 0);
  await refused(jan("GET", at(other.id)), 404, "not_found");
});

test("the order: one move, seen from what is there now, so two leads do not undo each other", async () => {
  const ids = Object.fromEntries(await Promise.all(["a", "b", "c", "d"].map(async (name) => [name, (await add(lead, name)).id] as const))) as Record<string, number>;
  const move = async (who: Somebody, name: string, column: string, after: number | null) => columns((await ok<{ projects: ProjectRow[] }>(who("PUT", at(ids[name]!, "/place"), { column, after }))).projects);
  assert.deepEqual(columns(await list(jan)), { now: "a b c d", next: "", later: "" });
  // Both have "a b c d" on their screen.
  await move(lead, "d", "now", null);
  assert.deepEqual(await move(second, "a", "next", null), { now: "d b c", next: "a", later: "" });
  assert.deepEqual(await move(lead, "b", "next", ids.a!), { now: "d c", next: "a b", later: "" });
  assert.deepEqual(await move(lead, "b", "next", ids.a!), { now: "d c", next: "a b", later: "" }, "the same again");
  assert.deepEqual(await move(second, "d", "next", ids.c!), { now: "c", next: "a b d", later: "" }, "the one before it has just gone elsewhere: at the end");

  await finish(lead, ids.a!);
  assert.deepEqual(await move(second, "a", "now", null), { now: "c", next: "b d", later: "" }, "done meanwhile");
  await ok(admin("DELETE", at(ids.c!)));
  assert.deepEqual(await move(second, "c", "later", null), { now: "", next: "b d", later: "" }, "gone meanwhile");
  assert.equal((await finish(lead, ids.a!, false)).doneAt, null);
  assert.deepEqual(columns(await list(fixer)), { now: "", next: "b d a", later: "" }, "back at the bottom of its column");
  await refused(fixer("PUT", at(999_999, "/place"), {}), 404, "not_found");
  await refused(lead("PUT", at(ids.a!, "/place"), { column: "now", after: null, position: 3 }), 400, "validation_failed");
});

test("days: a project takes along what is not done, once", async () => {
  const { id } = await add(lead);
  const [open, done, without] = [await subtask(lead, id, "Open"), await subtask(lead, id, "Done"), await subtask(lead, id, "Without")];
  for (const s of [open, done]) await editSubtask(lead, id, s.id, { start: "2026-12-28", end: "2027-01-03" });
  await ok(lead("PUT", at(id, `/subtasks/${done.id}/done`), { done: true }));
  const plan = (body: object) => ok<Project>(lead("PUT", at(id, "/days"), body));
  await plan({ start: "2026-12-28", end: "2027-01-31", along: true });
  for (const _ of [1, 2]) {
    const p = await plan({ start: "2027-01-04", end: "2027-02-07", along: true });
    assert.deepEqual([p.start, sub(p, open.id).start, sub(p, open.id).end, sub(p, done.id).start, sub(p, without.id).start], ["2027-01-04", "2027-01-04", "2027-01-10", "2026-12-28", null]);
  }
  assert.equal(sub(await plan({ start: "2027-01-11", end: "2027-02-07", along: false }), open.id).start, "2027-01-04");
  const none = await plan({ start: null, end: null, along: true });
  assert.deepEqual([none.start, none.end, sub(none, open.id).start], [null, null, "2027-01-04"]);

  for (const [start, end] of [["2027-02-30", "2027-03-01"], ["2027-01-02", "2027-01-01"], ["2027-01-01", null], [null, "2027-01-01"], ["1999-12-31", "2027-01-01"], ["2027-1-1", "2027-01-02"], ["", ""]]) {
    await refused(lead("PUT", at(id, "/days"), { start, end, along: true }), 400, "days_invalid");
    await refused(lead("PATCH", at(id, `/subtasks/${without.id}`), { start, end }), 400, "days_invalid");
  }
  // One of both: with the one that is there.
  await refused(lead("PATCH", at(id, `/subtasks/${without.id}`), { start: "2027-01-01" }), 400, "days_invalid");
  assert.deepEqual(sub(await editSubtask(lead, id, open.id, { end: "2027-01-12" }), open.id).end, "2027-01-12");
  await editSubtask(lead, id, open.id, { start: "2099-12-01", end: "2099-12-31" });
  await plan({ start: "2027-01-01", end: "2027-01-02", along: false });
  await refused(lead("PUT", at(id, "/days"), { start: "2027-01-09", end: "2027-01-10", along: true }), 400, "days_invalid");
  assert.equal((await read(lead, id)).start, "2027-01-01", "all of it or nothing");
});

test("taking what nobody does, and stopping", async () => {
  const { id } = await add(lead);
  const [one, two] = [await subtask(lead, id, "One"), await subtask(lead, id, "Two")];
  const take = (who: Somebody, sid: number) => who("POST", at(id, `/subtasks/${sid}/take`));
  await refused(fixer("POST", at(id, "/subtasks"), { name: "Mine" }), 403, "forbidden");
  for (const _ of [1, 2]) {
    const p = await ok<Project>(take(fixer, one.id));
    assert.deepEqual([sub(p, one.id).person, p.can.change, p.can.leave, p.people], [fixer.person, true, true, []]);
  }
  await refused(take(milan, one.id), 409, "subtask_taken");
  await ok(milan("PUT", at(id, `/subtasks/${two.id}/done`), { done: true }));
  await refused(take(milan, two.id), 409, "subtask_taken");
  await refused(take(milan, 999_999), 404, "not_found");

  // A fixer: himself, nobody, or who has it. A lead: anybody of the staff.
  await refused(fixer("PATCH", at(id, `/subtasks/${one.id}`), { personId: milan.id }), 403, "forbidden");
  await editSubtask(fixer, id, one.id, { personId: fixer.id, name: "Uno" });
  await editSubtask(lead, id, one.id, { personId: milan.id });
  await refused(lead("PATCH", at(id, `/subtasks/${one.id}`), { personId: jan.id }), 400, "not_staff");
  await editSubtask(lead, id, one.id, { personId: fixer.id });

  await ok(fixer("PUT", at(id, `/subtasks/${one.id}/done`), { done: true }));
  const three = await subtask(fixer, id, "Three"); // did one, so still may
  await ok(take(fixer, three.id));
  await edit(lead, id, { join: [fixer.id] });
  for (const _ of [1, 2]) {
    const p = await ok<Project>(fixer("POST", at(id, "/leave")));
    assert.deepEqual([p.people, sub(p, three.id).person, sub(p, one.id).person, p.can.leave], [[], null, fixer.person, false]);
  }
  await ok(fixer("PUT", at(id, `/subtasks/${one.id}/done`), { done: true }));
});

test("people on a project: only who came and who went, so two leads keep each other's", async () => {
  const { id } = await add(lead);
  await edit(lead, id, { join: [fixer.id] });
  const { person } = sub(await editSubtask(lead, id, (await subtask(lead, id)).id, { personId: fixer.id }), 1);
  assert.deepEqual(person, fixer.person);
  assert.deepEqual((await edit(second, id, { join: [milan.id, milan.id] })).people.map((p) => p.id), [fixer.id, milan.id]);
  const p = await edit(lead, id, { leave: [fixer.id, fixer.id, 999_999], about: "A few\r\nsentences" });
  assert.deepEqual([p.people, p.subtasks[0]!.person, p.about], [[milan.person], null, "A few\nsentences"]);
  await refused(lead("PATCH", at(id), { name: "Other", join: [jan.id] }), 400, "not_staff");
  assert.equal((await read(lead, id)).name, "Studio 1", "all of it or nothing");
  await refused(lead("PATCH", at(id), { about: "x".repeat(501) }), 400, "validation_failed");
});

test("a ticket behind a subtask: the ticket says who and whether it is done", async () => {
  const ticket = await report(jan, { title: "Secret words of the reporter" });
  const { id } = await add(lead);
  const { id: sid } = await subtask(lead, id, "Microphone", { ticketId: ticket, kind: "task" });
  const mine = async (who = lead) => sub(await read(who, id), sid);
  assert.deepEqual(await mine(), { id: sid, name: "Microphone", kind: "bug", done: false, person: null, start: null, end: null, ticket: { id: ticket, status: "new" } });
  await ok(fixer("POST", `/api/tickets/${ticket}/take`));
  assert.deepEqual([(await mine()).person, (await mine()).ticket!.status, (await read(fixer, id)).can.change, (await read(fixer, id)).can.leave], [fixer.person, "busy", true, false]);
  assert.deepEqual(await mine(jan), { id: sid, name: "Microphone", kind: "bug", done: false, person: fixer.person, start: null, end: null });
  assert.doesNotMatch(JSON.stringify([await read(lead, id), await list(lead), await list(jan)]), /Secret/);

  // The project cannot change what the ticket says.
  await refused(lead("PUT", at(id, `/subtasks/${sid}/done`), { done: true }), 409, "subtask_has_ticket");
  await refused(lead("POST", at(id, `/subtasks/${sid}/take`)), 409, "subtask_has_ticket");
  await refused(lead("PATCH", at(id, `/subtasks/${sid}`), { personId: null }), 409, "subtask_has_ticket");
  await edit(lead, id, { leave: [fixer.id] });
  assert.deepEqual((await mine()).person, fixer.person);

  await ok(fixer("POST", `/api/tickets/${ticket}/close`));
  assert.deepEqual([(await mine()).done, (await mine(jan)).done], [true, true]);
  await ok(jan("POST", `/api/tickets/${ticket}/reopen`, { body: "Again" }));
  assert.equal((await mine()).done, false);
  await ok(lead("PUT", `/api/tickets/${ticket}/assignee`, { userId: milan.id }));
  assert.deepEqual((await mine()).person, milan.person);

  await editSubtask(lead, id, sid, { kind: "feature", start: "2027-01-01", end: "2027-01-01" });
  await ok(milan("POST", `/api/tickets/${ticket}/close`));
  await ok(admin("DELETE", `/api/tickets/${ticket}`));
  assert.deepEqual(await mine(), { id: sid, name: "Microphone", kind: "feature", done: true, person: milan.person, start: "2027-01-01", end: "2027-01-01" });
  await ok(lead("PUT", at(id, `/subtasks/${sid}/done`), { done: false }));

  // And one that is still open.
  const open = await report(jan);
  await ok(fixer("POST", `/api/tickets/${open}/take`));
  const other = await subtask(lead, id, "Other", { ticketId: open });
  await ok(admin("DELETE", `/api/tickets/${open}`));
  assert.deepEqual([sub(await read(lead, id), other.id).done, sub(await read(lead, id), other.id).person], [false, fixer.person]);
});

test("a ticket is in one project at most, and goes on without it", async () => {
  const ticket = await report(jan);
  const [one, two] = [await add(lead, "One"), await add(lead, "Two", { hidden: true })];
  const put = (id: number, name = "Microphone") => lead("POST", at(id, "/subtasks"), { name, ticketId: ticket });
  for (const _ of [1, 2]) assert.equal((await ok<Project>(put(two.id))).subtasks.length, 1);
  for (const answer of [await put(one.id), await put(two.id, "Another name")]) assert.deepEqual([answer.status, answer.body], [409, { error: "ticket_in_project", message: "Two" }]);
  assert.deepEqual(Object.keys(await ok(jan("GET", `/api/tickets/${ticket}`))).filter((key) => /project|subtask/i.test(key)), []);
  await ok(lead("DELETE", at(two.id, `/subtasks/${sub(await read(lead, two.id), 1).id}`)));
  await ok(put(one.id));
  await ok(admin("DELETE", at(one.id)));
  assert.equal((await ok(jan("GET", `/api/tickets/${ticket}`))).status, "new");
  await ok(jan("POST", `/api/tickets/${ticket}/close`));
  await refused(put(two.id), 409, "ticket_closed");
  await refused(lead("POST", at(two.id, "/subtasks"), { name: "x", ticketId: 999_999 }), 404, "ticket_unknown");
});

test("subtasks: adding, ordering and removing, and all of it twice", async () => {
  const { id } = await add(lead);
  for (const name of ["a", "b", "b", "c"]) await subtask(lead, id, name);
  const [a, b, c] = (await read(lead, id)).subtasks.map((s) => s.id) as [number, number, number];
  const move = async (sid: number, after: number | null) => names((await ok<Project>(lead("PUT", at(id, `/subtasks/${sid}/place`), { after }))).subtasks).join("");
  assert.deepEqual([await move(c, null), await move(c, null), await move(a, b), await move(c, 999_999)], ["cab", "cab", "cba", "bac"]);
  for (const _ of [1, 2]) assert.equal(names((await ok<Project>(lead("DELETE", at(id, `/subtasks/${a}`)))).subtasks).join(""), "bc");
  const other = await add(lead, "Other");
  await ok(lead("DELETE", at(other.id, `/subtasks/${b}`)));
  await refused(lead("PATCH", at(other.id, `/subtasks/${b}`), { name: "x" }), 404, "not_found");
  assert.equal((await read(lead, id)).subtasks.length, 2, "through another project");

  const fill = t.p.ctx.db.prepare("INSERT INTO project_subtasks (project_id, position, name, kind, created_at) VALUES (?, 9, 'x', 'task', '')");
  for (let n = 2; n < 200; n++) fill.run(id);
  await refused(lead("POST", at(id, "/subtasks"), { name: "One more" }), 409, "too_many_subtasks");
});

test("at most 200 projects are open", async () => {
  const done = await add(lead, "Done");
  await finish(lead, done.id);
  const fill = t.p.ctx.db.prepare("INSERT INTO projects (name, column_name, position, hidden, created_at) VALUES ('x', 'later', 9, 0, '')");
  for (let n = 0; n < 200; n++) fill.run();
  await refused(lead("POST", "/api/projects", { name: "One more", column: "now", hidden: false }), 409, "too_many_projects");
  await refused(lead("PUT", at(done.id, "/done"), { done: false }), 409, "too_many_projects");
});

test("votes: only their number, and none on a finished project", async () => {
  const { id } = await add(lead);
  for (const _ of [1, 2]) await ok(jan("PUT", at(id, "/vote"), { on: true }));
  const p = await ok<Project>(eva("PUT", at(id, "/vote"), { on: true }));
  assert.deepEqual([p.votes, p.voted, (await read(admin, id)).votes, (await read(admin, id)).voted], [2, true, 2, false]);
  assert.doesNotMatch(JSON.stringify(await read(admin, id)), /jan|eva/);
  for (const _ of [1, 2]) assert.equal((await ok<Project>(jan("PUT", at(id, "/vote"), { on: false }))).votes, 1);
  await finish(lead, id);
  await refused(eva("PUT", at(id, "/vote"), { on: false }), 409, "project_done");
  assert.deepEqual([(await read(eva, id)).votes, (await read(eva, id)).voted, (await read(eva, id)).can.vote], [1, true, false]);
});

test("what was said while it was hidden stays with staff", async () => {
  const { id } = await add(lead);
  await say(jan, id, "Good plan");
  await edit(lead, id, { hidden: true });
  const hidden = await say(fixer, id, "They do not know yet");
  assert.deepEqual(hidden.comments.map((c) => c.staffOnly), [undefined, true]);
  await edit(lead, id, { hidden: false });
  await say(fixer, id, "They do not know yet", { staffOnly: true }); // the same again, as the page sends it
  assert.deepEqual((await read(lead, id)).comments.map((c) => c.staffOnly), [undefined, true]);
  assert.deepEqual([(await read(jan, id)).comments.map((c) => [c.author, c.body, "staffOnly" in c]), (await list(jan))[0]!.comments, (await list(fixer))[0]!.comments], [[[jan.person, "Good plan", false]], 1, 2]);
  assert.equal(await news(jan), 0);

  // The line below the box said "only staff", and it was shown meanwhile.
  await say(fixer, id, "Typed before", { staffOnly: true });
  await finish(lead, id, true, { body: "Also typed before", staffOnly: true });
  assert.equal((await read(jan, id)).comments.length, 1);
  // Somebody who lost their role while typing: it does not go to everybody, and nothing says where it went.
  assert.deepEqual((await say(jan, id, "Not for everybody", { staffOnly: true })).comments.map((c) => c.body), ["Good plan"]);

  // One he cannot know of is the same as one that is not there.
  const secret = hidden.comments[1]!.id;
  for (const cid of [secret, 999_999]) assert.equal((await ok<Project>(jan("DELETE", at(id, `/comments/${cid}`)))).comments.length, 1);
  assert.equal((await read(lead, id)).comments.length, 5);
});

test("comments: the same words are one, and only the writer and an administrator can delete them", async () => {
  const { id } = await add(lead);
  for (const _ of [1, 2]) assert.equal((await say(jan, id, " Good plan\r\n")).comments.length, 1);
  assert.equal((await say(eva, id, "Good plan")).comments.length, 2);
  assert.equal((await say(jan, id, "Good plan")).comments.length, 3, "said again after somebody else said something");
  await ok(admin("DELETE", at(id, `/comments/${(await read(lead, id)).comments[2]!.id}`)));
  later(11);
  const { comments } = await say(jan, id, "Good plan");
  assert.equal(comments.length, 3);
  await refused(lead("DELETE", at(id, `/comments/${comments[0]!.id}`)), 403, "forbidden");
  for (const _ of [1, 2]) assert.equal((await ok<Project>(jan("DELETE", at(id, `/comments/${comments[0]!.id}`)))).comments.length, 2);
  await ok(admin("DELETE", at(id, `/comments/${comments[1]!.id}`)));
  await refused(jan("POST", at(id, "/comments"), { body: " " }), 400, "validation_failed");
  await refused(jan("POST", at(id, "/comments"), { body: "x".repeat(5001) }), 400, "validation_failed");
  t.p.ctx.db.prepare("DELETE FROM users WHERE id = ?").run(jan.id);
  assert.deepEqual((await read(lead, id)).comments.map((c) => c.author), [null]);

  for (let n = 0; n < 60; n++) await say(eva, id, `Word ${n}`);
  await say(eva, id, "Word 59");
  await refused(eva("POST", at(id, "/comments"), { body: "One more" }), 429, "too_many_messages");
  for (let n = 0; n < 61; n++) await say(fixer, id, `Word ${n}`);
});

test("the same words: once for staff and once for everybody are two", async () => {
  const { id } = await add(lead);
  for (const _ of [1, 2]) await say(lead, id, "Friday", { staffOnly: true });
  for (const _ of [1, 2]) await say(lead, id, "Friday");
  assert.deepEqual((await read(lead, id)).comments.map((c) => c.staffOnly), [true, undefined]);
  // Words for staff in between: whoever cannot read them does not notice.
  await say(jan, id, "Yes");
  await say(fixer, id, "Not now", { staffOnly: true });
  assert.equal((await say(jan, id, "Yes")).comments.length, 2);
  // Also not by asking for staff only herself: how many comments are left in this hour would tell it.
  await say(jan, id, "Yes", { staffOnly: true });
  assert.equal((await read(lead, id)).comments.length, 4);
});

test("done, with a word, and back", async () => {
  const { id } = await add(lead);
  const s = await subtask(lead, id);
  const first = await finish(lead, id, true, { body: "Thanks!" });
  const again = await finish(lead, id, true, { body: "Thanks!" });
  assert.deepEqual([again.doneAt, again.comments.length], [first.doneAt, 1]);
  assert.equal((await finish(second, id, true, { body: "From me too" })).comments.length, 2);
  assert.deepEqual([names(await list(jan)), names(await list(jan, "/done"))], [[], ["Studio 1"]]);
  await say(jan, id, "Nice");
  for (const [method, path, body] of [["PATCH", "", { name: "x" }], ["PATCH", `/subtasks/${s.id}`, { name: "x" }], ["POST", "/leave"], ["PUT", "/days", { start: null, end: null }]] as const) await refused(lead(method, at(id, path), body), 409, "project_done");
  for (const _ of [1, 2]) assert.equal((await finish(lead, id, false)).doneAt, null);
  assert.equal((await read(lead, id)).comments.length, 3);
});

test("the last finished ones: five for somebody without a role, and hidden ones do not count", async () => {
  for (let n = 1; n <= 7; n++) {
    const { id } = await add(lead, `${n}`, { hidden: n === 6 });
    await say(lead, id, "Hello");
    await finish(lead, id);
    t.p.ctx.db.prepare("UPDATE projects SET done_at = ? WHERE id = ?").run(`2026-12-0${n}T12:00:00.000Z`, id);
    if (n !== 6) await say(jan, id, "Thanks");
    await say(lead, id, "You are welcome");
  }
  assert.deepEqual([names(await list(jan, "/done")).join(""), names(await list(fixer, "/done")).join("")], ["75432", "7654321"]);
  assert.equal(await news(jan), 5, "what is in no list has no mark either");
});

test("something new: for who is on it, wrote in it, or was put on it", async () => {
  const { id } = await add(lead);
  const all = async () => [await news(jan), await news(eva), await news(fixer), await news(milan), await news(lead)];
  await say(jan, id, "When?");
  assert.deepEqual(await all(), [0, 0, 0, 0, 1], "nobody is on it: a lead has to see it");
  await edit(lead, id, { join: [fixer.id] });
  assert.deepEqual(await all(), [0, 0, 1, 0, 0]);
  assert.equal((await read(fixer, id)).news, false);
  assert.deepEqual([await news(fixer), (await list(fixer))[0]!.news], [0, false]);
  await say(fixer, id, "In January");
  assert.deepEqual(await all(), [1, 0, 0, 0, 0]);
  await ok(jan("PUT", at(id, "/vote"), { on: true }));
  assert.equal(await news(jan), 1, "a change on the board is not opening it");
  await read(jan, id);
  await finish(lead, id, true, { body: "Done" });
  assert.deepEqual(await all(), [1, 0, 1, 0, 1], "the lead wrote in it too, and did not open it since the others did");
  await read(fixer, id);
  await finish(lead, id, false);

  // Off it and on it again, without a comment.
  await edit(lead, id, { leave: [fixer.id] });
  await new Promise((resolve) => setTimeout(resolve, 2));
  await edit(lead, id, { join: [fixer.id, lead.id] });
  assert.deepEqual([await news(fixer), await news(lead)], [1, 1]);
  await read(fixer, id);
  assert.equal(await news(fixer), 0);
  await ok(milan("POST", at(id, `/subtasks/${(await subtask(lead, id)).id}/take`)));
  await say(eva, id, "Hello");
  assert.equal(await news(milan), 1, "who has something to do is on it");
});

test("losing a role: off everything, what is open is free, what was done keeps the name", async () => {
  const [one, hidden] = [await add(lead, "One"), await add(lead, "Hidden", { hidden: true })];
  await edit(lead, one.id, { join: [fixer.id] });
  const [open, done, theirs] = [await subtask(lead, one.id, "Open"), await subtask(lead, one.id, "Done"), await subtask(lead, hidden.id)];
  for (const s of [open, done]) await editSubtask(lead, one.id, s.id, { personId: fixer.id });
  await editSubtask(lead, hidden.id, theirs.id, { personId: fixer.id });
  await ok(fixer("PUT", at(one.id, `/subtasks/${done.id}/done`), { done: true }));
  await say(fixer, hidden.id, "Between us");
  await setRoles(fixer, []);
  fixer.cookies.set(SESSION_COOKIE, startSession(t.p.ctx.db, fixer.id)); // that signed him out
  const p = await read(lead, one.id);
  assert.deepEqual([p.people, sub(p, open.id).person, sub(p, done.id).person, (await read(lead, hidden.id)).subtasks[0]!.person], [[], null, fixer.person, null]);
  assert.deepEqual([names(await list(fixer)), await news(fixer), (await read(fixer, one.id)).can], [["One"], 0, { vote: true, tick: false, change: false, lead: false, leave: false, erase: false }]);
  await refused(fixer("GET", at(hidden.id)), 404, "not_found");
  assert.equal(sub(await ok<Project>(lead("PUT", at(one.id, `/subtasks/${done.id}/done`), { done: false })), done.id).person, null, "not done after all: then it is free");
});

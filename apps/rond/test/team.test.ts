/** Categories, who gets which report, and what happens to the work of people who lose their role. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { serializeRoles, type Role } from "@rond/platform";
import type { Name } from "../server/categories.ts";
import type { Person } from "../server/people.ts";
import type { TicketSummary } from "../server/ticket-view.ts";
import { ok, refused, report, somebody, startRond, type Somebody, type TestPlatform } from "./helpers.ts";

interface Open {
  categories: { id: number; name: Name; goesTo: Person[] }[];
}
interface Settings {
  categories: { id: number; name: Name; fixerIds: number[]; archived: boolean; tickets: number }[];
  staff: (Person & { reachable: boolean })[];
}
interface Team {
  people: { id: number; name: string; roles: Role[]; reachable: boolean; categoryIds: number[]; assigned: number; helping: number }[];
  me: { mailNew: boolean };
  mailEnabled: boolean;
}

let t: TestPlatform;
let [jan, admin] = [] as unknown as Somebody[];
test.beforeEach(async () => {
  t = await startRond();
  jan = somebody(t, "jan");
  admin = somebody(t, "boss", ["admin"]);
});
test.afterEach(() => t.stop());

const categories = async () => (await ok<Open>(jan("GET", "/api/categories"))).categories;
const settings = () => ok<Settings>(admin("GET", "/api/settings/categories"));
const save = (method: string, path: string, body?: unknown) => admin(method, `/api/settings/categories${path}`, body);
/** The first administrator is made by the platform, without a mail address. */
const FIRST = { id: 1, name: "admin" };

test("a new installation has seven categories in two languages", async () => {
  assert.deepEqual((await categories()).map((c) => c.name.en), ["Studio and broadcast", "Workplace and account", "Website and app", "Studio and building", "Software bug", "New idea", "Not sure"]);
  for (const { name } of await categories()) assert.ok(name.nl && name.nl !== name.en);
});

test("who gets a report: the people of the category, or all fixers, or the administrators", async () => {
  const goesTo = async () => (await categories())[0]!.goesTo.map((p) => p.name);
  assert.deepEqual(await goesTo(), ["boss"]);
  const lead = somebody(t, "lead", ["lead"]);
  assert.deepEqual(await goesTo(), ["boss"], "a project lead does not get everything");
  const [zoe, fixer] = [somebody(t, "Zoe", ["fixer"]), somebody(t, "fixer", ["fixer", "lead"])];
  assert.deepEqual(await goesTo(), ["fixer", "Zoe"], "by name");
  await ok(lead("PUT", "/api/team/me", { categoryIds: [1] }));
  assert.deepEqual(await goesTo(), ["lead"]);
  assert.deepEqual((await categories())[1]!.goesTo, [fixer.person, zoe.person]);
  assert.deepEqual((await ok<{ goesTo: Person[] }>(jan("POST", "/api/tickets", { categoryId: 1, title: "Title", body: "x" }), 201)).goesTo, [lead.person]);
});

test("a report passes over accounts without a mail address, as long as there is anybody else", async () => {
  const change = (sql: string) => t.p.ctx.db.prepare(`UPDATE users SET ${sql}`).run();
  const goesTo = async (who: Somebody) => (await ok<Open>(who("GET", "/api/categories"))).categories[0]!.goesTo.map((p) => p.name);
  const [silent, zoe, lead] = [somebody(t, "silent", ["fixer"], { email: null }), somebody(t, "zoe"), somebody(t, "lead", ["lead"])];
  await ok(silent("PUT", "/api/team/me", { categoryIds: [1] }));
  assert.deepEqual([await goesTo(jan), await goesTo(admin)], [["boss"], ["boss"]], "also when that is only who reports it");
  change("roles = '[\"fixer\"]' WHERE username = 'zoe'");
  await ok(zoe("PUT", "/api/team/me", { categoryIds: [1] }));
  assert.deepEqual([await goesTo(jan), await goesTo(zoe)], [["zoe"], ["boss"]]);

  change("email = NULL WHERE username != 'lead'");
  assert.deepEqual([await goesTo(jan), await goesTo(lead)], [["lead"], ["lead"]], "the only one who can be told");
  somebody(t, "mia", ["lead"]);
  assert.deepEqual(await goesTo(lead), ["mia"]);
  change("email = NULL");
  assert.deepEqual([await goesTo(jan), await goesTo(silent)], [["silent", "zoe"], ["zoe"]], "nobody can be told: the same as when everybody can");
  change("roles = '[]' WHERE username != 'admin'");
  assert.deepEqual(await goesTo(jan), ["admin"], "a new installation");
});

test("categories: add, change, order, archive, delete", async () => {
  const fixer = somebody(t, "fixer", ["fixer"]);
  let { categories: list, staff } = await ok<Settings>(save("POST", "", { name: { nl: "  Bus en  vervoer " }, fixerIds: [fixer.id, fixer.id] }));
  const id = list.at(-1)!.id;
  assert.deepEqual(list.at(-1), { id, name: { en: "Bus en vervoer", nl: "Bus en vervoer" }, fixerIds: [fixer.id], archived: false, tickets: 0 });
  assert.deepEqual(staff, [{ ...FIRST, reachable: false }, { ...admin.person, reachable: true }, { ...fixer.person, reachable: true }]);

  await refused(save("POST", "", { name: { en: " " }, fixerIds: [] }), 400, "category_name_required");
  await refused(save("POST", "", { name: { en: "STUDIO and broadcast" }, fixerIds: [] }), 409, "category_name_taken");
  await refused(save("POST", "", { name: { en: "Travel" }, fixerIds: [jan.id] }), 400, "not_staff");
  assert.equal((await settings()).categories.length, 8, "a refusal leaves nothing behind");
  assert.equal((await save("POST", "", { name: { en: "x".repeat(61) }, fixerIds: [] })).status, 400);

  const change = { name: { en: "Travel", nl: "Vervoer" }, fixerIds: [], archived: false };
  list = (await ok<Settings>(save("PUT", `/${id}`, change))).categories;
  assert.deepEqual([list.at(-1)!.name, list.at(-1)!.fixerIds], [change.name, []]);
  await refused(save("PUT", `/${id}`, { ...change, name: { en: "Not sure" } }), 409, "category_name_taken");

  // While an administrator has the page open, somebody can join or leave a category. So each part can be sent alone.
  await ok(fixer("PUT", "/api/team/me", { categoryIds: [id] }));
  const only = async (part: object) => {
    const { name, fixerIds, archived } = (await ok<Settings>(save("PUT", `/${id}`, part))).categories.at(-1)!;
    return [name, fixerIds, archived];
  };
  assert.deepEqual(await only({ name: { nl: "Bus" } }), [{ en: "Bus", nl: "Bus" }, [fixer.id], false]);
  assert.deepEqual(await only({ archived: true }), [{ en: "Bus", nl: "Bus" }, [fixer.id], true]);
  assert.deepEqual(await only({ fixerIds: [] }), [{ en: "Bus", nl: "Bus" }, [], true]);
  assert.deepEqual(await only({}), [{ en: "Bus", nl: "Bus" }, [], true]);
  assert.deepEqual(await only(change), [change.name, [], false]);

  await refused(save("PUT", "/99", change), 404, "not_found");
  await refused(save("DELETE", "/99"), 404, "not_found");

  const order = [id, 7, 6, 5, 4, 3, 2, 1];
  assert.deepEqual((await ok<Settings>(save("PUT", "/order", { ids: order }))).categories.map((c) => c.id), order);
  assert.deepEqual((await categories()).map((c) => c.id), order);
  for (const wrong of [order.slice(1), [...order, id], [...order.slice(1), 7], [...order.slice(1), 99]]) await refused(save("PUT", "/order", { ids: wrong }), 400, "validation_failed");

  const ticket = await report(jan, { categoryId: id });
  await refused(save("DELETE", `/${id}`), 409, "category_in_use");
  assert.equal((await settings()).categories[0]!.tickets, 1);
  await ok(save("PUT", `/${id}`, { ...change, archived: true }));
  assert.ok(!(await categories()).some((c) => c.id === id));
  await refused(jan("POST", "/api/tickets", { categoryId: id, title: "Title", body: "x" }), 400, "category_unknown");
  assert.deepEqual((await ok(jan("GET", `/api/tickets/${ticket}`))).category, { id, name: change.name }, "the ticket keeps it");
  assert.equal((await ok<Settings>(save("DELETE", "/7"))).categories.length, 7);
});

test("a very long list is refused without looking at everything in it", async () => {
  const fixer = somebody(t, "fixer", ["fixer"]);
  const zeros = Array(100_000).fill(0);
  for (const answer of [
    await fixer("PUT", "/api/team/me", { categoryIds: zeros }),
    await save("POST", "", { name: { en: "Travel" }, fixerIds: zeros }),
    await save("PUT", "/1", { fixerIds: zeros }),
    await save("PUT", "/order", { ids: zeros }),
  ]) assert.deepEqual([answer.status, answer.body.error, answer.body.issues.length < 3], [400, "validation_failed", true]);
});

test("a category that a ticket passed through is part of its history", async () => {
  const id = await report(jan);
  for (const categoryId of [2, 3]) await ok(admin("PATCH", `/api/tickets/${id}`, { categoryId }));
  await refused(save("DELETE", "/2"), 409, "category_in_use");
  assert.equal((await ok<Settings>(save("DELETE", "/1"))).categories.length, 6, "the first one is not in the history");
});

test("one category stays open", async () => {
  const { categories: list } = await settings();
  const archive = (c: (typeof list)[number]) => save("PUT", `/${c.id}`, { name: c.name, fixerIds: [], archived: true });
  for (const c of list.slice(1)) await ok(archive(c));
  await refused(archive(list[0]!), 409, "last_category");
  await refused(save("DELETE", `/${list[0]!.id}`), 409, "last_category");
  await ok(archive(list[1]!));
  await ok(save("DELETE", `/${list[1]!.id}`));
});

test("team: what everybody is good at and has to do", async () => {
  const [fixer, helper] = [somebody(t, "fixer", ["fixer"]), somebody(t, "helper", ["fixer", "lead"])];
  const [a, b, c] = [await report(jan), await report(jan, { title: "No light" }), await report(jan, { title: "No picture" })];
  for (const id of [a, b, c]) await ok(fixer("POST", `/api/tickets/${id}/take`));
  for (const id of [b, c]) await ok(fixer("POST", `/api/tickets/${id}/helpers`, { userId: helper.id }));
  await ok(fixer("POST", `/api/tickets/${c}/close`));

  let team = await ok<Team>(fixer("PUT", "/api/team/me", { categoryIds: [4, 1, 4] }));
  assert.deepEqual(team, {
    people: [
      { ...admin.person, roles: ["admin"], reachable: true, categoryIds: [], assigned: 0, helping: 0 },
      { ...fixer.person, roles: ["fixer"], reachable: true, categoryIds: [1, 4], assigned: 2, helping: 0 },
      { ...helper.person, roles: ["fixer", "lead"], reachable: true, categoryIds: [], assigned: 0, helping: 1 },
    ],
    me: { mailNew: true },
    mailEnabled: false,
  });
  t.p.mail.saveConfig({ enabled: true, host: "mail.example.com", fromAddress: "rond@example.com" });
  team = await ok<Team>(fixer("PUT", "/api/team/me", { mailNew: false }));
  assert.deepEqual([team.me.mailNew, team.people[1]!.categoryIds], [false, [1, 4]], "what is not sent stays");
  assert.equal(team.mailEnabled, true, "so the page does not promise mail that nobody sends");
  assert.equal((await ok<Team>(helper("GET", "/api/team"))).me.mailNew, true);
  assert.equal((await ok<Team>(fixer("PUT", "/api/team/me", { mailNew: true }))).me.mailNew, true);

  // Somebody who does not see an archived category cannot throw away what was set there.
  const { name } = (await settings()).categories[0]!;
  const archived = (value: boolean) => ok(save("PUT", "/1", { name, fixerIds: [fixer.id], archived: value }));
  await archived(true);
  await refused(fixer("PUT", "/api/team/me", { categoryIds: [1] }), 400, "category_unknown");
  team = await ok<Team>(fixer("PUT", "/api/team/me", { categoryIds: [5] }));
  assert.deepEqual(team.people[1]!.categoryIds, [5]);
  assert.deepEqual((await settings()).categories[0]!.fixerIds, [fixer.id]);
});

test("without a mail address: not on the team page, until there is something to do", async () => {
  const [silent, fixer] = [somebody(t, "silent", ["fixer"], { email: null }), somebody(t, "fixer", ["fixer"])];
  const id = await report(jan);
  const team = async (who: Somebody) => (await ok<Team>(who("GET", "/api/team"))).people.map((p) => [p.name, p.reachable]);
  const [others, all] = [[["boss", true], ["fixer", true]], [["boss", true], ["fixer", true], ["silent", false]]];
  assert.deepEqual([await team(fixer), await team(silent)], [others, all], "for yourself you are always there");

  // They keep their role, so whatever they do and whatever somebody sends still works.
  await ok(silent("PUT", "/api/team/me", { categoryIds: [1] }));
  assert.deepEqual(await team(fixer), all);
  assert.deepEqual((await ok<Settings>(save("PUT", "/1", { fixerIds: [] }))).staff.at(-1), { ...silent.person, reachable: false });
  assert.deepEqual(await team(fixer), others);
  await ok(fixer("POST", `/api/tickets/${id}/helpers`, { userId: silent.id }));
  assert.deepEqual(await team(fixer), all);
  await ok(silent("POST", `/api/tickets/${id}/take`));
  assert.deepEqual(await team(fixer), all);

  await ok(admin("PUT", `/api/tickets/${id}/assignee`, { userId: FIRST.id }));
  await ok(save("PUT", "/2", { fixerIds: [FIRST.id] }));
  await ok(admin("PUT", `/api/users/${silent.id}`, { roles: [] }));
  const first = async () => (await ok<Team>(fixer("GET", "/api/team"))).people[0];
  const row = { ...FIRST, roles: ["admin"], reachable: false, categoryIds: [2], assigned: 1, helping: 0 };
  assert.deepEqual(await first(), row, "their work does not become free when somebody else loses a role");
  await ok(admin("PUT", `/api/users/${FIRST.id}`, { roles: ["admin"], email: "admin@example.com" }));
  assert.deepEqual(await first(), { ...row, reachable: true });
});

for (const how of ["loses the last role", "is deleted", "lost the role while Rond was not running"]) {
  test(`somebody who ${how}: the work is free again`, async () => {
    const [fixer, helper] = [somebody(t, "fixer", ["fixer", "lead"]), somebody(t, "helper", ["fixer"])];
    const [open, done, helping] = [await report(jan), await report(jan, { title: "No light" }), await report(jan, { title: "No picture" })];
    for (const id of [open, done]) await ok(fixer("POST", `/api/tickets/${id}/take`));
    await ok(fixer("POST", `/api/tickets/${done}/close`));
    await ok(helper("POST", `/api/tickets/${helping}/take`));
    await ok(helper("POST", `/api/tickets/${helping}/helpers`, { userId: fixer.id }));
    await ok(fixer("PUT", "/api/team/me", { categoryIds: [1, 2] }));

    await ok(admin("PUT", `/api/users/${fixer.id}`, { roles: ["fixer"] }));
    assert.equal((await ok(helper("GET", `/api/tickets/${open}`))).assignee?.name, "fixer", "another role is no reason");

    if (how === "is deleted") await ok(admin("DELETE", `/api/users/${fixer.id}`));
    else if (how === "loses the last role") await ok(admin("PUT", `/api/users/${fixer.id}`, { roles: [] }));
    else {
      t.p.ctx.db.prepare("UPDATE users SET roles = ? WHERE id = ?").run(serializeRoles([]), fixer.id);
      await t.p.server.close();
      t = { ...(await startRond(t.root)) };
    }
    const again = somebody(t, "later", ["fixer"]);
    const read = (id: number) => ok(again("GET", `/api/tickets/${id}`));
    const person = how === "is deleted" ? null : fixer.person;

    let ticket = await read(open);
    assert.deepEqual([ticket.status, ticket.assignee, ticket.messages.at(-1)!.event, ticket.messages.at(-1)!.author], ["new", null, { type: "released", person }, null]);
    ticket = await read(helping);
    assert.deepEqual([ticket.helpers, ticket.messages.at(-1)!.event], [[], { type: "helpEnded", person }]);
    const { categories: list } = await ok<Open>(somebody(t, "visitor")("GET", "/api/categories"));
    assert.deepEqual(list[0]!.goesTo.map((p) => p.name), ["helper", "later"]);

    // What was done stays as it was, until it opens again.
    assert.deepEqual((await read(done)).assignee, person);
    ticket = await ok(again("POST", `/api/tickets/${done}/reopen`, { body: "Not solved" }));
    assert.deepEqual([ticket.status, ticket.assignee], ["new", null]);
    const { tickets } = await ok<{ tickets: TicketSummary[] }>(again("GET", "/api/tickets"));
    assert.deepEqual(tickets.filter((x) => !x.assignee).map((x) => x.id), [open, done]);
  });
}

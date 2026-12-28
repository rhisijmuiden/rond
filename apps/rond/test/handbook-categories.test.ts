import assert from "node:assert/strict";
import { test } from "node:test";
import type { Handbook, HandbookCategory } from "../shared/handbook/contract.ts";
import { emptyHandbook } from "./handbook-world.ts";
import { ok, refused, somebody, startRond, type Somebody, type TestPlatform } from "./helpers.ts";

const URL = "/api/settings/handbook/categories";
type Answer = { categories: HandbookCategory[] };
/** The six that the page suggests, or something like it. */
const SIX = ["Broadcast", "Studio", "Network", "Website", "Accounts", "Building"].map((en) => ({ en, nl: `${en} (nl)` }));

let t: TestPlatform;
let admin: Somebody;
test.before(async () => {
  t = await startRond();
  admin = somebody(t, "alex", ["admin"]);
});
test.beforeEach(() => emptyHandbook(t));
test.after(() => t.stop());

const names = ({ categories }: Answer) => categories.map((c) => c.name.en);

test("a new installation has none, and six come in with one click, in that order", async () => {
  assert.deepEqual((await ok<Handbook>(admin("GET", "/api/handbook"))).categories, []);
  const { categories } = await ok<Answer>(admin("POST", URL, { names: SIX }));
  assert.deepEqual(categories, SIX.map((name, i) => ({ id: i + 1, name })));
  assert.deepEqual((await ok<Handbook>(admin("GET", "/api/handbook"))).categories, categories);
});

test("all of them or none", async () => {
  await ok(admin("POST", URL, { names: [{ en: "studio", nl: "Opnamestudio" }] }));
  const one = await ok<Answer>(admin("PUT", `${URL}/1`, { name: { en: "studio" } })); // capitals do not make another name
  assert.deepEqual(one.categories, [{ id: 1, name: { en: "studio", nl: "studio" } }]);
  await refused(admin("POST", URL, { names: SIX }), 409, "main_category_name_taken");
  await refused(admin("POST", URL, { names: [SIX[0], SIX[0]] }), 409, "main_category_name_taken");
  await refused(admin("POST", URL, { names: [SIX[0], { en: " " }] }), 400, "category_name_required");
  for (const wrong of [[], [...SIX, ...SIX, ...SIX, ...SIX], [{ en: "x".repeat(61) }]]) await refused(admin("POST", URL, { names: wrong }), 400, "validation_failed");
  assert.deepEqual(names(await ok<Answer>(admin("PUT", `${URL}/order`, { ids: [1] }))), ["studio"]);
});

test("another name and another order", async () => {
  await ok(admin("POST", URL, { names: SIX.slice(0, 3) }));
  assert.deepEqual(names(await ok<Answer>(admin("PUT", `${URL}/order`, { ids: [3, 1, 2] }))), ["Network", "Broadcast", "Studio"]);
  assert.deepEqual(names(await ok<Answer>(admin("POST", URL, { names: [{ nl: "Gebouw" }] }))), ["Network", "Broadcast", "Studio", "Gebouw"]);
  for (const ids of [[1, 2, 3], [1, 2, 3, 3], [1, 2, 3, 4, 4]]) await refused(admin("PUT", `${URL}/order`, { ids }), 400, "validation_failed");
  await refused(admin("PUT", `${URL}/1`, { name: { en: "NETWORK" } }), 409, "main_category_name_taken");
  await refused(admin("PUT", `${URL}/1`, { name: {} }), 400, "category_name_required");
  await refused(admin("PUT", `${URL}/9`, { name: { en: "New" } }), 404, "not_found");
  assert.equal((await ok<Answer>(admin("PUT", `${URL}/1`, { name: { en: "On air", nl: "Uitzending" } }))).categories[1]!.name.nl, "Uitzending");
});

test("one with something in it cannot go, also when that was put aside; an empty one can", async () => {
  await ok(admin("POST", URL, { names: SIX }));
  t.p.ctx.db.exec(`INSERT INTO articles (category_id, kind, title, created_at, archived) VALUES (1, 'howto', 'Restart', '', 0), (2, 'howto', 'Old', '', 1);
                   INSERT INTO links (category_id, name, url, purpose, also_called, only_here) VALUES (3, 'Player', 'https://player.example.com/', '', '', 0);`);
  for (const id of [1, 2, 3]) await refused(admin("DELETE", `${URL}/${id}`), 409, "main_category_in_use");
  assert.deepEqual(names(await ok<Answer>(admin("DELETE", `${URL}/5`))), ["Broadcast", "Studio", "Network", "Website", "Building"]);
  await refused(admin("DELETE", `${URL}/5`), 404, "not_found");
});

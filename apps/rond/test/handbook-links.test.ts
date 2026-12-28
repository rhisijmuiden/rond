import assert from "node:assert/strict";
import { test } from "node:test";
import type { Link, Links } from "../shared/handbook/contract.ts";
import { addCategories, draft, emptyHandbook, publish, written } from "./handbook-world.ts";
import { ok, refused, somebody, startRond, type Somebody, type TestPlatform } from "./helpers.ts";

let t: TestPlatform;
let [kim, sam, admin] = [] as unknown as Somebody[];
/** What Rond wrote in its log about changes. */
let lines: Record<string, unknown>[] = [];
test.before(async () => {
  t = await startRond();
  [kim, sam, admin] = [somebody(t, "kim", ["fixer"]), somebody(t, "sam", ["lead"]), somebody(t, "alex", ["admin"])];
  t.p.ctx.log.info = ((about: Record<string, unknown>, message: string) => void (message === "a change in the handbook or the links" && lines.push(about))) as typeof t.p.ctx.log.info;
});
test.beforeEach(() => {
  emptyHandbook(t);
  addCategories(t, "Studio", "Network");
  lines = [];
});
test.after(() => t.stop());

const PLAYER = { categoryId: 1, name: "Player", url: "https://player.example.com/", purpose: "Listen to what is on air", alsoCalled: "radio, stream", onlyHere: true, articleId: null };
const add = async (who: Somebody, more: Partial<Link> = {}) => (await ok<Links>(who("POST", "/api/links", { ...PLAYER, ...more }), 201)).links.at(-1)!;
const all = async () => (await ok<Links>(kim("GET", "/api/links"))).links;

test("adding a link; the same one again gives no second one", async () => {
  const answer = await ok<Links>(kim("POST", "/api/links", { categoryId: 2, name: " Player ", url: "HTTPS://Player.example.com" }), 201);
  const link = { id: 1, categoryId: 2, name: "Player", url: "https://player.example.com/", purpose: "", alsoCalled: "", onlyHere: false, articleId: null, changed: null };
  assert.deepEqual(answer, { categories: [{ id: 1, name: { en: "Studio", nl: "Studio" } }, { id: 2, name: { en: "Network", nl: "Network" } }], links: [link] });
  assert.deepEqual(await ok(sam("POST", "/api/links", PLAYER)), answer);
  assert.deepEqual(await add(kim, { url: "http://player.example.lan:8080/live?room=1" }), { ...PLAYER, id: 2, url: "http://player.example.lan:8080/live?room=1", changed: null });
});

test("what a link cannot be", async () => {
  for (const url of ["player.example.com", "ftp://example.com", "mailto:kim@example.com", "/handbook/1", "javascript:alert(1)", "https://kim:password@example.com", "https://", `https://example.com/${"x".repeat(2000)}`, ""]) {
    await refused(kim("POST", "/api/links", { ...PLAYER, url }), 400, "address_invalid");
  }
  for (const wrong of [{ name: "" }, { name: "x".repeat(81) }, { purpose: "x".repeat(201) }, { alsoCalled: "x".repeat(201) }, { onlyHere: "yes" }]) await refused(kim("POST", "/api/links", { ...PLAYER, ...wrong }), 400, "validation_failed");
  await refused(kim("POST", "/api/links", { ...PLAYER, categoryId: 9 }), 400, "category_unknown");
  const { id: missed } = await ok<{ id: number }>(kim("POST", "/api/handbook/to-write", { title: "Player" }), 201);
  for (const articleId of [missed, 99]) await refused(kim("POST", "/api/links", { ...PLAYER, articleId }), 400, "article_unknown");
  assert.deepEqual(await all(), []);
  const { id } = await add(kim);
  await refused(kim("PUT", `/api/links/${id}`, { url: "player" }), 400, "address_invalid");
  await refused(kim("PUT", "/api/links/9", { name: "Radio" }), 404, "not_found");
});

test("a change says who did it; the same again is no change", async () => {
  const article = await written(kim);
  const link = await add(kim);
  assert.deepEqual((await ok<Links>(sam("PUT", `/api/links/${link.id}`, { name: "Player", url: "https://player.example.com" }))).links, [link]);
  const [after] = (await ok<Links>(sam("PUT", `/api/links/${link.id}`, { url: "https://radio.example.com", articleId: article.id, onlyHere: false }))).links;
  assert.deepEqual(after, { ...link, url: "https://radio.example.com/", articleId: article.id, onlyHere: false, changed: { by: sam.person, at: after!.changed!.at } });
  await ok(kim("PUT", `/api/links/${link.id}`, { url: "https://radio.example.com" }));
  assert.deepEqual(await all(), [after]);
});

test("changing a link and deleting one stand in the log, with who did it and what stood there", async () => {
  const link = await add(kim);
  await ok(sam("PUT", `/api/links/${link.id}`, { name: "Radio", url: "https://wrong.example.com" }));
  await refused(sam("DELETE", `/api/links/${link.id}`), 403, "forbidden");
  await ok(admin("DELETE", `/api/links/${link.id}`));
  assert.deepEqual(await all(), []);
  const path = `/api/links/${link.id}`;
  const [player, radio] = [{ name: "Player", url: "https://player.example.com/" }, { name: "Radio", url: "https://wrong.example.com/" }];
  assert.deepEqual(lines, [
    { user: kim.id, method: "POST", path: "/api/links", status: 201, article: null },
    { user: sam.id, method: "PUT", path, status: 200, article: null, before: player },
    { user: sam.id, method: "DELETE", path, status: 403, article: null, before: radio },
    { user: admin.id, method: "DELETE", path, status: 200, article: null, before: radio },
  ]);
});

test("every change in the handbook gives one line, with the number of the article; reading gives none", async () => {
  const d = await draft(kim);
  await ok(publish(kim, d));
  await ok(sam("GET", "/api/handbook/articles/1"));
  await ok(admin("PUT", "/api/settings/handbook/categories/2", { name: { en: "Cables" } }));
  const second = await draft(kim, { articleId: 1, baseVersionId: 1, title: "The desk" });
  assert.deepEqual(
    lines.map((l) => [l.user, l.method, l.path, l.status, l.article]),
    [
      [kim.id, "POST", "/api/handbook/drafts", 201, null],
      [kim.id, "POST", "/api/handbook/drafts/1/publish", 200, 1],
      [admin.id, "PUT", "/api/settings/handbook/categories/2", 200, undefined],
      [kim.id, "POST", "/api/handbook/drafts", 201, 1],
    ],
  );
  assert.ok(!JSON.stringify(lines).includes("On the desk"), "nothing of what somebody wrote");

  await ok(publish(kim, second));
  const third = await draft(kim, { articleId: 1, baseVersionId: 2 });
  lines = [];
  const calls: [Somebody, string, string, unknown?][] = [
    [kim, "PUT", "/api/handbook/drafts/3", { savedAt: third.savedAt }],
    [kim, "DELETE", "/api/handbook/drafts/3"],
    [kim, "POST", "/api/handbook/articles/1/checks", { problem: "It stays dark" }],
    [sam, "PATCH", "/api/handbook/checks/1", { repaired: true }],
    [kim, "DELETE", "/api/handbook/checks/1?why=password"],
    [sam, "PATCH", "/api/handbook/articles/1", { archived: true }],
    [sam, "POST", "/api/handbook/versions/1/putback", { baseVersionId: 2 }],
    [admin, "DELETE", "/api/handbook/versions/3/earlier"],
    [admin, "DELETE", "/api/handbook/articles/1"],
  ];
  for (const [who, method, url, body] of calls) await ok(who(method, url, body));
  await ok(sam("POST", "/api/handbook/to-write", { title: "Lamp" }), 201);
  assert.deepEqual(lines, [
    ...calls.map(([who, method, url]) => ({ user: who.id, method, path: url.split("?")[0], status: 200, article: 1 })),
    { user: sam.id, method: "POST", path: "/api/handbook/to-write", status: 201, article: 2 },
  ]);
});

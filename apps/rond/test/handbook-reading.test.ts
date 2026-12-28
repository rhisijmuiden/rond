/** What stands around an article: what people said about it, what came before, and what it has to do with. */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Article, Handbook, Links, Version, Written } from "../shared/handbook/contract.ts";
import { addCategories, changed, doc, draft, emptyHandbook, p, read, steps, written } from "./handbook-world.ts";
import { ok, refused, somebody, startRond, type Somebody, type TestPlatform } from "./helpers.ts";

let t: TestPlatform;
let [kim, sam, admin] = [] as unknown as Somebody[];
test.before(async () => {
  t = await startRond();
  [kim, sam, admin] = [somebody(t, "kim", ["fixer"]), somebody(t, "sam", ["lead"]), somebody(t, "alex", ["admin"])];
});
test.beforeEach(() => {
  emptyHandbook(t);
  addCategories(t, "Studio", "Network");
});
test.after(() => t.stop());

const inList = async (who: Somebody, id: number) => (await ok<Handbook>(who("GET", "/api/handbook"))).articles.find((a) => a.id === id)!;
const say = (who: Somebody, id: number, problem?: string) => ok<Article>(who("POST", `/api/handbook/articles/${id}/checks`, { problem }));
const repair = (who: Somebody, check: number, repaired = true) => ok<Article>(who("PATCH", `/api/handbook/checks/${check}`, { repaired }));
const ago = (days: number) => new Date(Date.now() - days * 24 * 60 * 60_000).toISOString();
/** As if everything that people said about articles so far was longer ago. */
const earlier = (days: number) => {
  const { db } = t.p.ctx;
  for (const [table, column] of [["article_versions", "created_at"], ["articles", "created_at"], ["article_checks", "at"]] as const) db.prepare(`UPDATE ${table} SET ${column} = ?`).run(ago(days));
};

test("it worked: that is when somebody looked at it last, and the line on top stays", async () => {
  const { id } = await written(kim);
  const { problems: [line] } = await say(sam, id, "  It stays\n dark ");
  assert.deepEqual([line!.by, line!.text], [sam.person, "It stays dark"]);
  earlier(5);
  assert.deepEqual([(await inList(kim, id)).problem, (await inList(kim, id)).lookedAt], [{ by: sam.person }, (await read(kim, id)).problems[0]!.at]);

  const after = await say(kim, id);
  assert.deepEqual([after.checked!.by, after.problems.length, after.problem], [kim.person, 1, { by: sam.person }]);
  assert.equal(after.lookedAt, after.checked!.at);
  const { checked, problems, lookedAt } = await ok<Article>(kim("DELETE", `/api/handbook/checks/${after.checked!.id}`));
  assert.deepEqual([checked, problems.length], [null, 1], "undo");
  assert.equal(lookedAt, problems[0]!.at);
});

test("it is right again: that takes the line away, and undo brings it back", async () => {
  const { id } = await written(kim);
  const { problems: [line] } = await say(sam, id, "It stays dark");
  earlier(5);
  const after = await repair(kim, line!.id);
  assert.deepEqual([after.problems, after.problem, after.checked], [[], null, null]);
  assert.ok(after.lookedAt > ago(1), "somebody looked at it");
  t.p.ctx.db.prepare("UPDATE article_checks SET repaired_at = ?").run(ago(3));
  const twice = await repair(sam, line!.id);
  assert.ok(twice.lookedAt < ago(2), "a second time does not make it later");
  const back = await repair(kim, line!.id, false);
  assert.deepEqual([back.problems[0]!.text, back.lookedAt], ["It stays dark", back.problems[0]!.at]);
  const { checked } = await say(kim, id);
  await refused(kim("PATCH", `/api/handbook/checks/${checked!.id}`, { repaired: true }), 404, "not_found");
  await refused(kim("PATCH", "/api/handbook/checks/99", { repaired: true }), 404, "not_found");
});

test("the lists say who was the first to see that something is wrong, also when that account is gone", async () => {
  const robin = somebody(t, "robin", ["fixer"]);
  const { id } = await written(kim);
  const first = await say(robin, id, "It stays dark");
  await say(sam, id, "The button is gone");
  assert.deepEqual((await inList(kim, id)).problem, { by: robin.person });
  await ok(admin("DELETE", `/api/users/${robin.id}`));
  assert.deepEqual((await inList(kim, id)).problem, { by: null });
  assert.deepEqual((await read(kim, id)).problems.map((c) => c.by), [null, sam.person]);
  await repair(kim, first.problems[0]!.id);
  assert.deepEqual((await inList(kim, id)).problem, { by: sam.person });
});

test("you take back your own answer; an administrator can take back every answer", async () => {
  const { id } = await written(kim);
  const { problems } = await say(sam, id, "It stays dark");
  const { checked } = await say(sam, id);
  for (const check of [checked!.id, problems[0]!.id]) await refused(kim("DELETE", `/api/handbook/checks/${check}`), 403, "forbidden");
  await ok(admin("DELETE", `/api/handbook/checks/${problems[0]!.id}`));
  const left = await ok<Article>(sam("DELETE", `/api/handbook/checks/${checked!.id}`));
  assert.deepEqual([left.checked, left.problems, left.lookedAt], [null, [], left.version.at]);
  await refused(sam("DELETE", `/api/handbook/checks/${checked!.id}`), 404, "not_found");
});

test("the same answer again within ten minutes is one answer; another answer, another person or another text is not", async () => {
  const article = await written(kim);
  const count = () => (t.p.ctx.db.prepare("SELECT COUNT(*) AS n FROM article_checks").get() as { n: number }).n;
  const first = await say(kim, article.id);
  assert.equal(first.problem, null);
  assert.deepEqual(await say(kim, article.id), first);
  await say(kim, article.id, "It stays dark");
  const { problems: [line] } = await say(kim, article.id, "It stays dark");
  await say(kim, article.id, "The button is gone");
  await say(sam, article.id);
  assert.equal(count(), 4);
  await repair(sam, line!.id);
  assert.equal((await say(kim, article.id, "It stays dark")).problems.length, 2, "it was right for a moment");
  await changed(kim, article, { doc: doc(p("Under the desk")) });
  assert.notEqual((await say(kim, article.id)).checked!.id, first.checked!.id, "about the new version");
  earlier(11 / (24 * 60));
  await say(kim, article.id);
  assert.equal(count(), 7);
  for (const problem of ["", " \n", "x".repeat(301)]) await refused(kim("POST", `/api/handbook/articles/${article.id}/checks`, { problem }), 400, "validation_failed");
  assert.equal((await say(kim, article.id, "x".repeat(300))).problems.at(-1)!.text.length, 300);
});

test("a new version does not say that it is right", async () => {
  const first = await written(kim);
  earlier(5);
  const second = await changed(kim, first, { doc: doc(p("Another way")) });
  assert.ok(second.lookedAt < ago(4));
  await say(sam, first.id, "It stays dark");
  const { checked } = await say(sam, first.id);
  const third = await changed(kim, second, { doc: doc(p("One more")) });
  assert.deepEqual([third.checked, third.problems.length], [checked, 1]);
});

test("put aside: it can still be read and changed, and stays aside until somebody takes it back", async () => {
  const article = await written(kim);
  assert.equal((await ok<Article>(sam("PATCH", `/api/handbook/articles/${article.id}`, { archived: true }))).archived, true);
  assert.equal((await inList(kim, article.id)).archived, true);
  assert.equal((await changed(kim, article, { title: "The old mixer" })).archived, true);
  assert.equal((await ok<Article>(kim("PATCH", `/api/handbook/articles/${article.id}`, { archived: false }))).archived, false);
  await refused(kim("PATCH", `/api/handbook/articles/${article.id}`, {}), 400, "validation_failed");
  await refused(kim("PATCH", "/api/handbook/articles/99", { archived: true }), 404, "not_found");
});

test("earlier versions stay whole, and one can be put back", async () => {
  const first = await written(kim, { kind: "howto", title: "Restart", alsoCalled: "reboot", categoryId: 1, doc: doc(steps("Press it", "Wait")) });
  const second = await changed(sam, first, { kind: "explanation", title: "Restarting", alsoCalled: "", categoryId: 2, doc: doc(steps("Do not", "Really")) });
  assert.deepEqual([first.steps, second.steps], [2, 0], "a list in an explanation is no list of steps");
  await say(sam, first.id, "It stays dark");
  assert.deepEqual(await ok<Version[]>(kim("GET", `/api/handbook/articles/${first.id}/versions`)), [second.version, first.version]);
  const { kind, title, alsoCalled, doc: text } = first;
  assert.deepEqual(await ok<Version & Written>(kim("GET", `/api/handbook/versions/${first.version.id}`)), { ...first.version, kind, title, alsoCalled, doc: text });

  const putback = (who: Somebody, baseVersionId: number) => who("POST", `/api/handbook/versions/${first.version.id}/putback`, { baseVersionId });
  await refused(putback(kim, first.version.id), 409, "article_changed");
  const back = await ok<Article>(putback(sam, second.version.id));
  assert.deepEqual([back.kind, back.title, back.alsoCalled, back.doc, back.steps], [kind, title, alsoCalled, text, 2]);
  assert.deepEqual([back.version.by, back.categoryId, back.problems.length, back.checked], [sam.person, 2, 1, null], "in the name of who did it, in the same place, and nobody said that it is right");
  assert.deepEqual(await ok(putback(sam, second.version.id)), back, "pressed twice");
  assert.equal((await ok<Version[]>(kim("GET", `/api/handbook/articles/${first.id}/versions`))).length, 3);
  for (const url of ["/api/handbook/versions/99", "/api/handbook/articles/99/versions"]) await refused(kim("GET", url), 404, "not_found");
});

test("what goes with an article: links that say so, and links whose address stands in the text", async () => {
  const add = async (name: string, url: string, articleId: number | null = null) => (await ok<Links>(kim("POST", "/api/links", { categoryId: 1, name, url, articleId }), 201)).links.at(-1)!;
  const { id } = await written(kim, { doc: doc(p("Look at", "https://status.example.com"), p('Or type "href":"https://typed.example.com/"')) });
  const [status, mixer] = [await add("Status", "https://STATUS.example.com"), await add("Mixer", "http://mixer.example.lan", id)];
  await add("One page of it", "https://status.example.com/page");
  await add("Typed", "https://typed.example.com");
  assert.deepEqual((await read(kim, id)).links, [status, mixer]);
  await ok(admin("DELETE", `/api/handbook/articles/${id}`));
  assert.deepEqual((await ok<Links>(kim("GET", "/api/links"))).links[1], { ...mixer, articleId: null }, "the link stays");
});

test("read as well: articles that this one has a link to, or that have a link to this one", async () => {
  const to = (id: number | string) => doc(p("Read", `/handbook/${id}`));
  const [one, lonely] = [await written(kim, { title: "One" }), await written(kim, { title: "Lonely", doc: doc(p('Or type "href":"/handbook/1"')) })];
  const two = await written(kim, { title: "Two", doc: to(`${one.id}#step-2`) });
  t.p.ctx.db.prepare("UPDATE sqlite_sequence SET seq = ? WHERE name = 'articles'").run(one.id * 10 - 1);
  const ten = await written(kim, { title: "Ten", doc: to(one.id * 10) }); // a link to itself
  assert.equal(ten.id, one.id * 10, "its number begins with that of the first one");
  const titles = async (id: number) => (await read(kim, id)).related.map((a) => a.title);
  assert.deepEqual([await titles(one.id), await titles(two.id), await titles(lonely.id), await titles(ten.id)], [["Two"], ["One"], [], []]);
  assert.deepEqual((await read(kim, one.id)).related, [await inList(kim, two.id)]);
  // An earlier version that had a link does not count, and neither does a title that is still to write.
  await changed(kim, two, { doc: to(99) });
  assert.deepEqual([await titles(one.id), await titles(two.id)], [[], []]);
});

test("your own drafts and the missed titles come newest first", async () => {
  for (const title of ["One", "Two"]) await ok(kim("POST", "/api/handbook/to-write", { title }), 201);
  for (const [title, days] of [["Three days", 3], ["One day", 1], ["Two days", 2]] as const) t.p.ctx.db.prepare("UPDATE article_drafts SET saved_at = ? WHERE id = ?").run(ago(days), (await draft(kim, { title })).id);
  const { toWrite, drafts } = await ok<Handbook>(kim("GET", "/api/handbook"));
  assert.deepEqual([toWrite.map((a) => a.title), drafts.map((d) => d.title)], [["Two", "One"], ["One day", "Two days", "Three days"]]);
});

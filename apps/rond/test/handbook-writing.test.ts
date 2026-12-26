/** Drafts, and what happens when they are published. */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Article, Draft, Handbook, Missing } from "../shared/handbook/contract.ts";
import { addCategories, changed, doc, draft, emptyHandbook, fields, p, publish, read, save, saved, steps, written } from "./handbook-world.ts";
import { ok, refused, somebody, startRond, type Somebody, type TestPlatform } from "./helpers.ts";

let t: TestPlatform;
let [kim, sam, admin] = [] as unknown as Somebody[];
test.before(async () => {
  t = await startRond();
  [kim, sam, admin] = [somebody(t, "kim", ["fixer"]), somebody(t, "sam", ["lead"]), somebody(t, "alex", ["admin"])];
});
test.beforeEach(() => {
  emptyHandbook(t);
  addCategories(t, "Studio", "Network", "Building");
});
test.after(() => t.stop());

const count = (table: "article_versions" | "article_drafts" | "articles") => (t.p.ctx.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
const handbook = (who: Somebody) => ok<Handbook>(who("GET", "/api/handbook"));
const missed = async (who: Somebody, title: string) => (await ok<{ id: number }>(who("POST", "/api/handbook/to-write", { title }), 201)).id;

test("a draft is there for one person: read, save, throw away and publish are 404 for everybody else, also for an administrator", async () => {
  const d = await draft(kim, { title: "New" });
  for (const who of [sam, admin]) {
    await refused(who("GET", `/api/handbook/drafts/${d.id}`), 404, "not_found");
    await refused(save(who, d, { title: "Mine now" }), 404, "not_found");
    await refused(who("DELETE", `/api/handbook/drafts/${d.id}`), 404, "not_found");
    await refused(publish(who, d), 404, "not_found");
    assert.deepEqual((await handbook(who)).drafts, []);
  }
  assert.deepEqual(await ok(kim("GET", `/api/handbook/drafts/${d.id}`)), d);
  assert.deepEqual((await handbook(kim)).drafts, [{ id: d.id, articleId: null, title: "New" }]);
});

test("a draft can be half done, and what is not sent stays as it is", async () => {
  const d = await draft(kim, { title: "", categoryId: null, doc: doc(p()) });
  assert.deepEqual([d.title, d.categoryId, d.doc], ["", null, doc(p())]);
  const after = await saved(kim, d, { title: "  Two\nlines " });
  const { id, savedAt } = await saved(kim, after, { categoryId: 2, kind: "howto", alsoCalled: "desk, board", doc: doc(steps("Press")) });
  assert.deepEqual(await ok(kim("GET", `/api/handbook/drafts/${id}`)), { id, articleId: null, baseVersionId: null, categoryId: 2, kind: "howto", title: "Two lines", alsoCalled: "desk, board", doc: doc(steps("Press")), savedAt });
  assert.ok(savedAt > after.savedAt && after.savedAt > d.savedAt);
  assert.deepEqual(await ok(kim("DELETE", `/api/handbook/drafts/${id}`)), { ok: true });
  await refused(kim("GET", `/api/handbook/drafts/${id}`), 404, "not_found");
});

test("the same new article again within ten minutes is the same draft: the first answer got lost", async () => {
  await draft(kim, { articleId: (await written(sam)).id }); // the same text, but of an article
  const first = await draft(kim);
  assert.deepEqual(await ok(kim("POST", "/api/handbook/drafts", fields())), first);
  for (const more of [{ categoryId: 2 }, { kind: "howto" as const }, { title: "The other mixer" }, { alsoCalled: "desk" }, { doc: doc(p("Under the desk")) }]) await draft(kim, more);
  await draft(sam);
  t.p.ctx.db.prepare("UPDATE article_drafts SET saved_at = ? WHERE id = ?").run(new Date(Date.now() - 11 * 60_000).toISOString(), first.id);
  assert.notEqual((await draft(kim)).id, first.id);
});

test("one draft of an article for each person: a second one on another screen gives the first", async () => {
  const { id, version } = await written(kim);
  const first = await draft(kim, { articleId: id, baseVersionId: version.id, title: "Typed at home" });
  assert.deepEqual(await ok(kim("POST", "/api/handbook/drafts", fields({ articleId: id, title: "Typed at work" }))), first);
  const other = await draft(sam, { articleId: id, baseVersionId: version.id });
  assert.deepEqual([(await read(kim, id)).draftId, (await read(kim, id)).writing], [first.id, [sam.person]]);
  for (const [minutes, writing] of [[59, [sam.person]], [61, []]] as const) {
    t.p.ctx.db.prepare("UPDATE article_drafts SET saved_at = ? WHERE id = ?").run(new Date(Date.now() - minutes * 60_000).toISOString(), other.id);
    assert.deepEqual((await read(kim, id)).writing, writing, `${minutes} minutes without a change`);
  }
  await refused(kim("POST", "/api/handbook/drafts", fields({ articleId: 99 })), 404, "not_found");
});

test("a category or a version that is gone, or of another article, counts as nothing picked", async () => {
  const [one, two] = [await written(kim), await written(kim, { title: "Another" })];
  const d = await draft(kim, { articleId: one.id, baseVersionId: two.version.id, categoryId: 9 });
  assert.deepEqual([d.baseVersionId, d.categoryId], [null, null]);
  const after = await saved(kim, d, { baseVersionId: one.version.id, categoryId: 3 });
  await ok(admin("DELETE", "/api/settings/handbook/categories/3"));
  const now = await ok<Draft>(kim("GET", `/api/handbook/drafts/${after.id}`));
  assert.deepEqual([now.baseVersionId, now.categoryId], [one.version.id, null]);
  await saved(kim, after, { baseVersionId: 99, categoryId: 3 });
  assert.equal((await ok<Draft>(kim("GET", `/api/handbook/drafts/${d.id}`))).baseVersionId, null);
});

test("what is wrong with a text comes back with its place, and nothing is saved", async () => {
  const before = await draft(kim);
  const link = (href: string) => p("here", href);
  const cases: [unknown, string, string[]][] = [
    [doc(p("One"), link("javascript:alert(1)")), "link_not_allowed", ["doc", "content", "1", "content", "0", "marks", "0", "attrs", "href"]],
    [doc(link("https://name:password@example.com/")), "link_not_allowed", ["doc", "content", "0", "content", "0", "marks", "0", "attrs", "href"]],
    [doc(p("x".repeat(200_001))), "too_long", ["doc", "content", "0", "content", "0"]],
    [doc({ type: "script" }), "unknown_block", ["doc", "content", "0"]],
    [undefined, "wrong_type", ["doc"]],
  ];
  for (const [text, message, path] of cases) {
    for (const answer of [await kim("POST", "/api/handbook/drafts", fields({ title: "Other", doc: text })), ...(text === undefined ? [] : [await save(kim, before, { doc: text })])]) {
      assert.deepEqual([answer.status, answer.body.error, answer.body.issues], [400, "validation_failed", [{ code: "custom", message, path }]]);
    }
  }
  assert.deepEqual(await ok(kim("GET", `/api/handbook/drafts/${before.id}`)), before);
  assert.equal(count("article_drafts"), 1);
  for (const wrong of [{ title: "x".repeat(121) }, { alsoCalled: "x".repeat(201) }, { kind: "poem" as "howto" }]) await refused(save(kim, before, wrong), 400, "validation_failed");
});

test("a draft can be a megabyte; everything else keeps its own limit", async () => {
  // Every other piece in bold: that takes more than the words do.
  const bold = Array.from({ length: 8_000 }, (_, i) => ({ type: "text", text: `${i} ${"word ".repeat(4)}`, ...(i % 2 && { marks: [{ type: "bold" }] }) }));
  const large = doc({ type: "paragraph", content: bold });
  assert.ok(JSON.stringify(large).length > 300_000);
  const d = await draft(kim, { doc: large });
  await saved(kim, d, { doc: large });
  await refused(kim("POST", "/api/handbook/to-write", { title: "x".repeat(300_000) }), 413, "error");
  await refused(kim("POST", "/api/handbook/drafts", fields({ title: "x".repeat(1_100_000) })), 413, "error");
});

test("publishing: everybody sees it, and the draft is gone", async () => {
  const d = await draft(kim, { kind: "howto", title: "Restart the stream", alsoCalled: "broadcast, on air", categoryId: 2, doc: doc(p(), steps("Press it.", "Wait a minute."), { type: "heading", content: [{ type: "text", text: "How you know it worked" }] }, p()) });
  const article = await ok<Article>(publish(kim, d));
  assert.deepEqual(article, {
    id: 1,
    title: "Restart the stream",
    kind: "howto",
    categoryId: 2,
    steps: 2,
    lookedAt: article.version.at,
    problem: null,
    archived: false,
    alsoCalled: "broadcast, on air",
    doc: doc(steps("Press it.", "Wait a minute.")), // without what was left empty
    version: { id: 1, by: kim.person, at: article.version.at },
    checked: null,
    problems: [],
    links: [],
    related: [],
    writing: [],
    draftId: null,
  });
  assert.deepEqual(await read(sam, 1), article);
  const { articles, drafts } = await handbook(kim);
  const { id, title, kind, categoryId, steps: n, lookedAt, problem, archived } = article;
  assert.deepEqual([articles, drafts], [[{ id, title, kind, categoryId, steps: n, lookedAt, problem, archived }], []]);
});

test("publishing needs a title, a category for what is new, and a text", async () => {
  let d = await draft(kim, { title: "", categoryId: null, doc: doc(p(" "), steps("")) }) as Pick<Draft, "id" | "savedAt">;
  await refused(publish(kim, d), 400, "article_title_required");
  d = await saved(kim, d, { title: "The mixer" });
  await refused(publish(kim, d), 400, "category_unknown");
  d = await saved(kim, d, { categoryId: 1 });
  await refused(publish(kim, d), 400, "article_empty");
  d = await saved(kim, d, { doc: doc(p("On the desk")) });
  assert.equal(count("articles"), 0, "nothing is left of what did not work");
  await ok(publish(kim, d));
});

test("publishing twice gives one version and the same answer", async () => {
  const d = await draft(kim);
  const first = await ok<Article>(publish(kim, d));
  assert.deepEqual(await ok(publish(kim, d)), first);
  assert.equal(count("article_versions"), 1);
  await refused(publish(sam, d), 404, "not_found");
});

test("a text from another screen does not go out by accident: saving and publishing with an old moment are 409", async () => {
  const d = await draft(kim);
  const later = await saved(kim, d, { doc: doc(p("Half a sen")) });
  await refused(publish(kim, d), 409, "draft_changed");
  await refused(save(kim, d, { title: "Something else" }), 409, "draft_changed");
  const now = await ok<Draft>(kim("GET", `/api/handbook/drafts/${d.id}`));
  assert.deepEqual([now.title, now.doc, now.savedAt, count("article_versions")], [d.title, doc(p("Half a sen")), later.savedAt, 0]);
});

test("two saves in one millisecond are two saves", async () => {
  const later = new Date(Date.now() + 60_000).toISOString();
  const { id } = await draft(kim);
  t.p.ctx.db.prepare("UPDATE article_drafts SET saved_at = ?").run(later); // the clock of the server went back a little
  const { savedAt } = await saved(kim, { id, savedAt: later }, { title: "Next" });
  assert.equal(Date.parse(savedAt), Date.parse(later) + 1);
});

test("two people from the same version: the second gets 409, and with the newest one theirs comes on top", async () => {
  const article = await written(kim);
  const base = { articleId: article.id, baseVersionId: article.version.id, categoryId: null };
  const [ofKim, ofSam] = [await draft(kim, { ...base, doc: doc(p("Kim")) }), await draft(sam, { ...base, doc: doc(p("Sam")) })];
  const { version } = await ok<Article>(publish(kim, ofKim));
  await refused(publish(sam, ofSam), 409, "article_changed");
  assert.deepEqual(await ok(sam("GET", `/api/handbook/drafts/${ofSam.id}`)), ofSam, "the draft stays");
  assert.deepEqual((await read(sam, article.id)).doc, doc(p("Kim")));
  await ok(publish(sam, await saved(sam, ofSam, { baseVersionId: version.id })));
  assert.deepEqual((await read(kim, article.id)).doc, doc(p("Sam")));
  const versions = await ok<{ id: number; by: unknown }[]>(kim("GET", `/api/handbook/articles/${article.id}/versions`));
  assert.deepEqual(versions.map((v) => v.by), [sam.person, kim.person, kim.person]);
});

test("nothing changed: no new version, but another category counts; nothing picked leaves it where a colleague put it", async () => {
  const first = await written(kim, { doc: doc(p("One"), p()) });
  const moved = await changed(sam, first, { categoryId: 3, doc: doc(p("One")) });
  assert.deepEqual([moved.version, moved.categoryId, count("article_versions")], [first.version, 3, 1]);
  const longer = await changed(kim, first, { doc: doc(p("Longer")) });
  assert.deepEqual([longer.categoryId, count("article_versions")], [3, 2]);
  for (const more of [{ title: "The other mixer" }, { alsoCalled: "desk" }, { kind: "howto" as const }]) await changed(kim, await read(kim, first.id), more);
  assert.equal(count("article_versions"), 5);
});

test("a title that somebody missed has its number from the start, and the article gets it", async () => {
  const id = await missed(sam, "The Café mixer");
  assert.equal((await ok<{ id: number }>(kim("POST", "/api/handbook/to-write", { title: "the cafe  mixer" }))).id, id, "the same name");
  const { articles, toWrite } = await handbook(kim);
  assert.deepEqual([articles, toWrite], [[], [{ id, title: "The Café mixer", by: sam.person, at: toWrite[0]!.at }]]);
  assert.deepEqual(await ok<Missing>(kim("GET", `/api/handbook/articles/${id}`)), { ...toWrite[0], writing: [], draftId: null });

  const article = await written(kim, { title: "The cafe mixer" });
  assert.equal(article.id, id);
  assert.deepEqual([(await handbook(kim)).toWrite, article.lookedAt], [[], article.version.at]);
  assert.equal((await ok<{ id: number }>(kim("POST", "/api/handbook/to-write", { title: "The cafe mixer" }))).id, id, "an article has this name now");
  await refused(kim("POST", "/api/handbook/to-write", { title: " " }), 400, "article_title_required");
});

test("an article that was begun at a missed title keeps the number, also with another title", async () => {
  const id = await missed(sam, "Mixer");
  const d = await draft(kim, { articleId: id, title: "The mixer in studio 1" });
  assert.deepEqual((await ok<Missing>(sam("GET", `/api/handbook/articles/${id}`))).writing, [kim.person]);
  const second = await draft(sam, { articleId: id, title: "Mixer" });
  assert.equal((await ok<Article>(publish(kim, d))).id, id);
  assert.equal((await handbook(kim)).articles[0]!.title, "The mixer in studio 1");
  await refused(publish(sam, second), 409, "article_changed"); // two people on one title
  await refused(publish(sam, await saved(sam, second, { title: "" })), 400, "article_title_required"); // what is missing comes first
});

test("a missed title can be removed by everybody, but not when an article has a link to it", async () => {
  const [id, longer] = [await missed(kim, "Mixer"), 10];
  t.p.ctx.db.prepare("INSERT INTO articles (id, title, created_at) VALUES (?, 'Lamp', '')").run(longer);
  const article = await written(kim, { title: "Other", doc: doc(p("See the lamp", `/handbook/${longer}#part-1`)) });
  await refused(sam("DELETE", `/api/handbook/to-write/${longer}`), 409, "article_linked");
  assert.deepEqual(await ok(sam("DELETE", `/api/handbook/to-write/${id}`)), { ok: true }, "10 begins with a 1 as well");
  await changed(kim, article, { doc: doc(p("Without a link")) });
  await ok(sam("DELETE", `/api/handbook/to-write/${longer}`));
  for (const who of [sam, admin]) await refused(who("DELETE", `/api/handbook/to-write/${article.id}`), 404, "not_found"); // on an old list it can still be a title
  await refused(admin("DELETE", `/api/handbook/articles/${await missed(kim, "Nothing yet")}`), 404, "not_found");
  for (const what of ["checks", "versions"]) await refused(kim(what === "checks" ? "POST" : "GET", `/api/handbook/articles/${await missed(kim, what)}/${what}`), 404, "not_found");
  await refused(kim("PATCH", `/api/handbook/articles/${await missed(kim, "Still nothing")}`, { archived: true }), 404, "not_found");
});

test("the article was deleted meanwhile: the draft becomes one for a new article", async () => {
  const article = await written(kim);
  const d = await draft(sam, { articleId: article.id, baseVersionId: article.version.id, doc: doc(p("Sam")) });
  await refused(sam("DELETE", `/api/handbook/articles/${article.id}`), 403, "forbidden");
  await ok(admin("DELETE", `/api/handbook/articles/${article.id}`));
  const now = await ok<Draft>(sam("GET", `/api/handbook/drafts/${d.id}`));
  assert.deepEqual([now.articleId, now.baseVersionId, now.doc], [null, null, d.doc]);
  assert.notEqual((await ok<Article>(publish(sam, d))).id, article.id);
});

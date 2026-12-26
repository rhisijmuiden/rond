/** The handbook is in every backup. What came later does not come back, and neither do its numbers: a link would lead to something else. */
import { SESSION_COOKIE, startSession } from "@rond/platform";
import assert from "node:assert/strict";
import { test } from "node:test";
import { startGraphMock } from "../../../packages/platform/test/graph-mock.ts";
import { browser } from "../../../packages/platform/test/helpers.ts";
import type { Links } from "../shared/handbook/contract.ts";
import { addCategories, changed, doc, draft, emptyHandbook, image, p, read, written } from "./handbook-world.ts";
import { jpeg, ok, somebody, startRond, upload, type Somebody, type TestPlatform } from "./helpers.ts";

let graph: Awaited<ReturnType<typeof startGraphMock>>;
let t: TestPlatform;
let kim: Somebody;
let target: number;
test.beforeEach(async () => {
  graph = await startGraphMock();
  Object.assign(process.env, { ROND_SSO_AUTHORITY: `${graph.base}/login`, ROND_GRAPH_URL: `${graph.base}/graph/v1.0`, ROND_GRAPH_BACKOFF_MS: "1" });
  graph.validRefresh.add("seed");
  t = await startRond();
  kim = somebody(t, "kim", ["fixer"]);
  target = t.p.backup.saveTarget({ name: "cloud", protocol: "onedrive", enabled: true, config: { tenant: "contoso", clientId: "app-1", folder: "rond", account: "a", refreshToken: "seed" } });
});
test.afterEach(async () => {
  await t.stop();
  await graph.close();
});

/** Stops and starts Rond, and signs Kim in again. */
async function restart() {
  await t.p.server.close();
  t = await startRond(t.root);
  const { id, person } = kim;
  kim = Object.assign(browser(t.p), { id, person });
  kim.cookies.set(SESSION_COOKIE, startSession(t.p.ctx.db, id));
}
const addLink = async (name: string) => (await ok<Links>(kim("POST", "/api/links", { categoryId: 1, name, url: "https://player.example.com" }), 201)).links.at(-1)!.id;
/** An article, a draft and a link, and the numbers that they got. */
const more = async (title: string) => {
  const { id, version } = await written(kim, { title });
  return [id, version.id, (await draft(kim, { title: `${title} again` })).id, await addLink(title)];
};

test("a restore brings back articles with their versions, drafts, pictures and links", async () => {
  addCategories(t, "Studio");
  const [shown, before, drafted] = [await upload(kim, jpeg(1200, 900)), await upload(kim, jpeg(800, 600)), await upload(kim, jpeg(640, 480))];
  const first = await written(kim, { doc: doc(p("One"), image(before)) });
  const { id, version } = await changed(kim, first, { doc: doc(p("Two"), image(shown)) });
  const d = await draft(kim, { articleId: id, baseVersionId: version.id, doc: doc(p("Three"), image(drafted)) });
  await addLink("Player");
  await ok(kim("POST", `/api/handbook/articles/${id}/checks`, { problem: "It stays dark" }));
  const everything = async () => [
    await ok(kim("GET", "/api/handbook")),
    await read(kim, id),
    await ok(kim("GET", `/api/handbook/articles/${id}/versions`)),
    await ok(kim("GET", `/api/handbook/versions/${first.version.id}`)),
    await ok(kim("GET", `/api/handbook/drafts/${d.id}`)),
    await ok(kim("GET", "/api/links")),
  ];
  const was = await everything();
  const backup = await t.p.backup.run(target, "full");
  await changed(somebody(t, "sam", ["lead"]), await read(kim, id), { doc: doc(p("Four")) });
  const later = await more("Later");

  await t.p.backup.prepareRestore(target, backup.id);
  await restart();
  assert.deepEqual(await everything(), was);
  for (const [picture, data] of [[shown, jpeg(1200, 900)], [before, jpeg(800, 600)], [drafted, jpeg(640, 480)]] as const) {
    const got = await t.p.server.inject({ method: "GET", url: `/api/attachments/${picture}`, headers: { cookie: `${SESSION_COOKIE}=${kim.cookies.get(SESSION_COOKIE)}` } });
    assert.ok(got.rawPayload.equals(data));
  }
  assert.ok((await more("New")).every((n, i) => n > later[i]!));
});

test("a backup from before the handbook: the tables come, and the numbers go on", async () => {
  const { db } = t.p.ctx;
  emptyHandbook(t);
  for (const table of ["article_pictures", "article_checks", "article_drafts", "article_versions", "links", "articles", "handbook_categories"]) db.exec(`DROP TABLE ${table}`);
  db.exec("DELETE FROM migrations WHERE scope = 'handbook'");
  const backup = await t.p.backup.run(target, "full");
  await restart();
  addCategories(t, "Studio");
  const later = await more("Later");

  await t.p.backup.prepareRestore(target, backup.id);
  await restart();
  assert.deepEqual(addCategories(t, "Studio"), [2]);
  t.p.ctx.db.prepare("UPDATE handbook_categories SET id = 1").run();
  assert.ok((await more("New")).every((n, i) => n > later[i]!));
});

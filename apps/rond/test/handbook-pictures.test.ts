/** Pictures of articles are ordinary uploads, so everything that is about uploads has to know the handbook. */
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { AttachmentStore } from "../server/attachments.ts";
import type { Article } from "../shared/handbook/contract.ts";
import { addCategories, changed, doc, draft, emptyHandbook, fields, image, p, publish, read, save, saved, written } from "./handbook-world.ts";
import { ok, png, refused, report, somebody, startRond, upload, uploadSmall, type Somebody, type TestPlatform } from "./helpers.ts";

let t: TestPlatform;
let [kim, sam, noor, admin] = [] as unknown as Somebody[];
test.before(async () => {
  t = await startRond();
  [kim, sam, noor, admin] = [somebody(t, "kim", ["fixer"]), somebody(t, "sam", ["lead"]), somebody(t, "noor"), somebody(t, "alex", ["admin"])];
});
test.beforeEach(() => {
  emptyHandbook(t);
  aDayLater();
  addCategories(t, "Studio");
});
test.after(() => t.stop());

const folder = () => join(t.p.ctx.config.dataDir, "attachments");
/** What is there, in the database and on the disk. */
const there = (...ids: string[]) => {
  const rows = (t.p.ctx.db.prepare("SELECT id FROM attachments").all() as { id: string }[]).map((r) => r.id);
  assert.deepEqual(readdirSync(folder()).sort(), rows.sort());
  return ids.map((id) => rows.includes(id));
};
const aDayLater = () => {
  t.p.ctx.db.prepare("UPDATE attachments SET created_at = '2020-01-01T00:00:00.000Z'").run();
  new AttachmentStore(t.p).cleanUp();
};

test("a picture stays as long as a version or a draft has it, and what nobody uses goes in the same round", async () => {
  const [now, before, drafted, loose] = [await upload(kim), await upload(kim), await upload(kim), await upload(kim)];
  const first = await written(kim, { doc: doc(p("One"), image(now), image(before)) });
  await changed(sam, first, { doc: doc(p("Two"), image(now)) });
  await saved(kim, await draft(kim, { title: "New" }), { doc: doc(p("Three"), image(drafted)) });
  aDayLater();
  assert.deepEqual(there(now, before, drafted, loose), [true, true, true, false]);
  assert.equal((await sam("GET", `/api/attachments/${before}`)).status, 200);
});

test("pictures of articles do not count as unused: somebody with a how-to of twenty can add another one", async () => {
  const pictures = [];
  for (let i = 0; i < 20; i++) pictures.push(await upload(kim));
  await refused(kim("POST", "/api/attachments", png(), { "content-type": "image/png" }), 429, "too_many_uploads");
  await draft(kim, { doc: doc(p("Look"), ...pictures.map(image)) });
  await upload(kim);
});

test("a picture of a ticket does not get into an article, and one of an article not into a ticket", async () => {
  const [inTicket, mine, ofSam] = [await upload(kim), await upload(kim), await upload(sam)];
  await report(kim, { attachmentIds: [inTicket] });
  const { db } = t.p.ctx;
  db.prepare("INSERT INTO attachments (id, name, type, size, width, height, uploader_id, created_at) VALUES (?, 'manual.pdf', 'file', 1, 0, 0, ?, ?)").run("f".repeat(32), kim.id, new Date().toISOString());
  const before = await draft(kim, { doc: doc(p("Look"), image(mine)) });
  for (const wrong of [inTicket, ofSam, "f".repeat(32), "0".repeat(32)]) {
    const text = doc(p("Look"), image(mine), { type: "callout", attrs: { kind: "careful" }, content: [p("This one"), image(wrong)] });
    for (const answer of [await kim("POST", "/api/handbook/drafts", fields({ title: "Other", doc: text })), await save(kim, before, { doc: text })]) {
      assert.deepEqual([answer.status, answer.body.error], [400, "validation_failed"]);
      assert.deepEqual(answer.body.issues, [{ code: "custom", path: ["doc", "content", "2", "content", "1"], message: "attachment_unknown" }]);
    }
  }
  assert.deepEqual(await ok(kim("GET", `/api/handbook/drafts/${before.id}`)), before);
  await refused(kim("POST", "/api/tickets", { categoryId: 1, title: "No sound", body: "Nothing", attachmentIds: [mine] }), 400, "attachment_unknown");
  await publish(kim, before);
  await refused(kim("POST", "/api/tickets", { categoryId: 1, title: "No sound", body: "Nothing", attachmentIds: [mine] }), 400, "attachment_unknown");
});

test("a picture of an article can be copied to another one; one in the draft of a colleague cannot", async () => {
  const [shown, hidden] = [await upload(kim), await upload(kim)];
  await written(kim, { doc: doc(p("One"), image(shown)) });
  await draft(kim, { title: "New", doc: doc(p("Two"), image(hidden)) });
  const copy = await written(sam, { title: "Copy", doc: doc(p("The same"), image(shown)) });
  assert.equal((await sam("POST", "/api/handbook/drafts", fields({ title: "Other", doc: doc(image(hidden)) }))).status, 400);
  await refused(sam("GET", `/api/attachments/${hidden}`), 404, "not_found");
  await ok(admin("DELETE", `/api/handbook/articles/${copy.id}`));
  assert.deepEqual(there(shown, hidden), [true, true]);
});

test("in the handbook it is for staff only, also for who put it there, and it does not change any more", async () => {
  const robin = somebody(t, "robin", ["fixer"]);
  const [id, drafted] = [await upload(robin), await upload(robin)];
  await written(robin, { doc: doc(p("Look"), image(id)) });
  await draft(robin, { title: "New", doc: doc(image(drafted)) });
  for (const url of [`/api/attachments/${id}`, `/api/attachments/${id}/small`]) assert.equal((await sam("GET", url)).status, 200);
  assert.equal((await robin("GET", `/api/attachments/${drafted}`)).status, 200);
  await refused(uploadSmall(robin, id), 403, "forbidden");
  await refused(robin("DELETE", `/api/attachments/${id}`), 403, "forbidden");
  t.p.ctx.db.prepare("UPDATE users SET roles = '[]' WHERE id = ?").run(robin.id);
  for (const who of [robin, noor]) for (const url of [`/api/attachments/${id}`, `/api/attachments/${id}/small`, `/api/attachments/${drafted}`]) await refused(who("GET", url), 404, "not_found");
  await refused(robin("DELETE", `/api/attachments/${id}`), 404, "not_found");
});

test("a draft keeps what was in it, for who takes back a change; after publishing or throwing away that is gone", async () => {
  const [stays, taken] = [await upload(kim), await upload(kim)];
  const both = { doc: doc(p("Look"), image(stays), image(taken)) };
  const one = { doc: doc(p("Look"), image(stays)) };
  const taken1 = await saved(kim, await draft(kim, both), one);
  assert.deepEqual(there(stays, taken), [true, true]);
  const back = await saved(kim, taken1, both);
  const article = await ok<Article>(publish(kim, await saved(kim, back, one)));
  assert.deepEqual(there(stays, taken), [true, false]);

  const other = await upload(sam);
  const thrown = await draft(sam, { articleId: article.id, baseVersionId: article.version.id, doc: doc(p("Look"), image(stays), image(other)) });
  await ok(sam("DELETE", `/api/handbook/drafts/${thrown.id}`));
  assert.deepEqual(there(stays, other), [true, false]);
});

test("an account that is deleted takes its drafts along with their pictures, not what it published", async () => {
  const gone = somebody(t, "gone", ["fixer"]);
  const [shown, before, drafted] = [await upload(gone), await upload(gone), await upload(gone)];
  const first = await written(gone, { doc: doc(p("One"), image(before)) });
  const { id } = await changed(gone, first, { doc: doc(p("Two"), image(shown)) });
  await draft(gone, { title: "New", doc: doc(image(drafted)) });
  await ok(admin("DELETE", `/api/users/${gone.id}`));
  aDayLater();
  assert.deepEqual(there(shown, before, drafted), [true, true, false]);
  const article = await read(sam, id);
  assert.deepEqual([article.version.by, article.writing], [null, []]);
  assert.equal((await sam("GET", `/api/attachments/${shown}`)).status, 200);
});

/** In the files of the database, also in small letters: that is how the words to search in are kept. */
const inFiles = (word: string) => ["app.db", "app.db-wal"].filter((name) => existsSync(join(t.p.ctx.config.dataDir, name)) && readFileSync(join(t.p.ctx.config.dataDir, name)).toString("latin1").toLowerCase().includes(word.toLowerCase()));

test("destroying what came before: the newest version stays, the words are out of the files and the pictures are gone", async () => {
  const SECRET = "Lantern" + "Meadow" + "42";
  const long = (words: string) => p(`${"Some text. ".repeat(1200)}${words}${" More text.".repeat(1200)}`);
  const [kept, gone, inDraft] = [await upload(kim), await upload(kim), await upload(sam)];
  const another = await written(kim, { title: "Another" });
  const first = await written(kim, { alsoCalled: SECRET, doc: doc(long(SECRET), image(kept), image(gone)) });
  const second = await changed(kim, first, { doc: doc(long(SECRET), image(kept)), alsoCalled: "" });
  const third = await changed(kim, second, { doc: doc(long("somebody"), image(kept)) });
  const other = await draft(sam, { articleId: first.id, baseVersionId: first.version.id, doc: doc(p("Sam"), image(kept), image(inDraft)) });
  assert.notDeepEqual(inFiles(SECRET), []);

  for (const who of [kim, sam]) await refused(who("DELETE", `/api/handbook/versions/${third.version.id}/earlier`), 403, "forbidden");
  await refused(noor("DELETE", `/api/handbook/versions/${third.version.id}/earlier`), 403, "forbidden");
  const versions = () => ok(kim("GET", `/api/handbook/articles/${first.id}/versions`));
  assert.deepEqual(await versions(), [third.version, second.version, first.version]);
  await ok(admin("DELETE", `/api/handbook/versions/${second.version.id}/earlier`));
  assert.deepEqual(await versions(), [third.version, second.version]);
  assert.deepEqual(await ok(admin("DELETE", `/api/handbook/versions/${third.version.id}/earlier`)), { ok: true });
  assert.deepEqual(await versions(), [third.version]);
  assert.deepEqual([await read(kim, first.id), await read(kim, another.id)], [{ ...third, writing: [sam.person], draftId: null }, another]);
  await refused(admin("GET", `/api/handbook/versions/${first.version.id}`), 404, "not_found");
  assert.deepEqual(inFiles(SECRET), []);
  assert.deepEqual(there(kept, gone, inDraft), [true, false, true]);

  // The draft of Sam goes on without the version it began with, and that means asking what to do.
  const now = await ok<{ baseVersionId: number | null; savedAt: string }>(sam("GET", `/api/handbook/drafts/${other.id}`));
  assert.equal(now.baseVersionId, null);
  await refused(publish(sam, other), 409, "article_changed");
});

test("deleting an article and taking back an answer leave nothing in the files either", async () => {
  const SECRET = "Harbour" + "Violet" + "77";
  const picture = await upload(kim);
  const article = await written(kim, { doc: doc(p(SECRET), image(picture)) });
  await ok(admin("DELETE", `/api/handbook/articles/${article.id}`));
  assert.deepEqual([inFiles(SECRET), there(picture)], [[], [false]]);
  await refused(kim("GET", `/api/handbook/articles/${article.id}`), 404, "not_found");

  const { id } = await written(kim);
  const { problems } = await ok<Article>(kim("POST", `/api/handbook/articles/${id}/checks`, { problem: `The password is ${SECRET}` }));
  assert.notDeepEqual(inFiles(SECRET), []);
  await ok(kim("DELETE", `/api/handbook/checks/${problems[0]!.id}`));
  assert.deepEqual(inFiles(SECRET), []);
});

/** The tables of the handbook come next to what is there, whatever version that is from. */
import { Db, MIGRATIONS as PLATFORM, migrate, openDb } from "@rond/platform";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { HANDBOOK_MIGRATIONS } from "../server/handbook/schema.ts";
import { MIGRATIONS } from "../server/schema.ts";
import { startRond } from "./helpers.ts";

const tables = (db: Db) => db.prepare("SELECT name, sql FROM sqlite_master ORDER BY name").all();

test("an installation of every earlier version starts with it, and keeps what it has", async () => {
  const fresh = await startRond();
  const wanted = tables(fresh.p.ctx.db);
  await fresh.stop();
  for (const last of MIGRATIONS.keys()) {
    const root = mkdtempSync(join(tmpdir(), "rond-test-"));
    mkdirSync(join(root, "data"));
    const before = openDb(join(root, "data"));
    migrate(before, PLATFORM.slice(0, 1));
    migrate(before, MIGRATIONS.slice(0, last + 1), "rond");
    before.prepare("INSERT INTO users (username, password_hash) VALUES ('jan', '!')").run();
    before.prepare("INSERT INTO tickets (title, body, category_id, status, reporter_id, created_at) VALUES ('No sound', 'x', 1, 'new', 1, '2026-12-01T12:00:00.000Z')").run();
    before.prepare("INSERT INTO attachments (id, name, type, size, width, height, uploader_id, ticket_id, created_at) VALUES ('a', 'a.png', 'image/png', 1, 1, 1, 1, 1, '2026-12-01T12:00:00.000Z')").run();
    before.close();
    const t = await startRond(root);
    const { db } = t.p.ctx;
    assert.deepEqual(tables(db), wanted);
    assert.equal(db.prepare("SELECT title FROM tickets JOIN attachments ON ticket_id = tickets.id").get()!.title, "No sound");
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
    await t.stop();
  }
});

test("another migration of the app can come before it and after it", () => {
  const other = "ALTER TABLE tickets ADD COLUMN place TEXT; CREATE TABLE places (id INTEGER PRIMARY KEY);";
  const after = (...steps: [string[], string][]) => {
    const db = new Db(":memory:");
    migrate(db);
    for (const [list, scope] of steps) migrate(db, list, scope);
    return [tables(db), db.prepare("SELECT * FROM migrations ORDER BY scope, idx").all()];
  };
  const all = [...MIGRATIONS, other];
  assert.deepEqual(after([MIGRATIONS, "rond"], [HANDBOOK_MIGRATIONS, "handbook"], [all, "rond"], [HANDBOOK_MIGRATIONS, "handbook"]), after([all, "rond"], [HANDBOOK_MIGRATIONS, "handbook"]));
});

test("code that forgets to look in the handbook gets an error, and does not delete a picture that is in use", async () => {
  const t = await startRond();
  const { db } = t.p.ctx;
  db.exec(`INSERT INTO attachments (id, name, type, size, width, height, created_at) VALUES ('a', 'a.png', 'image/png', 1, 1, 1, '');
           INSERT INTO article_drafts (user_id, kind, title, also_called, saved_at, doc) VALUES (1, 'howto', '', '', '', '{}');
           INSERT INTO article_pictures (attachment_id, draft_id) VALUES ('a', 1);`);
  assert.throws(() => db.prepare("DELETE FROM attachments WHERE ticket_id IS NULL").run(), /FOREIGN KEY/);
  assert.throws(() => db.prepare("INSERT INTO article_pictures (attachment_id) VALUES ('a')").run(), /CHECK/, "of a version or of a draft");
  await t.stop();
});

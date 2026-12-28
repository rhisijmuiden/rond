/** An update from 0.4.0, and a backup. */
import { Db, MIGRATIONS as PLATFORM, SESSION_COOKIE, Settings, migrate, openDb, startSession } from "@rond/platform";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { startGraphMock } from "../../../packages/platform/test/graph-mock.ts";
import { HANDBOOK_MIGRATIONS } from "../server/handbook/schema.ts";
import { PROJECT_MIGRATIONS } from "../server/projects/schema.ts";
import { MIGRATIONS } from "../server/schema.ts";
import { ok, report, somebody, startRond } from "./helpers.ts";
import { add, edit, finish, read, say, subtask } from "./projects-world.ts";

const tables = (db: Db) => db.prepare("SELECT name, sql FROM sqlite_master ORDER BY name").all();

test("an update from 0.4.0 keeps the mail that waits, and it goes out", async () => {
  const root = mkdtempSync(join(tmpdir(), "rond-test-"));
  mkdirSync(join(root, "data"));
  const before = openDb(join(root, "data"));
  migrate(before, PLATFORM);
  migrate(before, MIGRATIONS, "rond");
  migrate(before, HANDBOOK_MIGRATIONS, "handbook");
  before.exec(`INSERT INTO users (username, password_hash, email, roles) VALUES ('ton', '!', 'ton@example.com', '["fixer"]');
    INSERT INTO tickets (title, body, category_id, reporter_id, created_at) VALUES ('No sound', 'x', 1, NULL, '2026-12-01T12:00:00.000Z');
    INSERT INTO ticket_messages (ticket_id, kind, internal, body, created_at) VALUES (1, 'reply', 0, 'Still nothing', '2026-12-01T12:00:00.000Z');
    INSERT INTO mail_outbox (kind, user_id, ticket_id, message_id, attempts, next_at) VALUES ('new', 1, 1, NULL, 3, '2999-01-01T00:00:00.000Z'), ('answer', 1, 1, 1, 0, '2999-01-01T00:00:00.000Z')`);
  const waiting = (db: Db) => db.prepare("SELECT id, uid, kind, user_id, ticket_id, message_id, attempts, next_at FROM mail_outbox ORDER BY id").all();
  new Settings(before).set("mail", { enabled: true, host: "mail.example.com", fromAddress: "rond@example.com" }); // with mail off nothing waits
  const wanted = waiting(before);
  before.close();

  const t = await startRond(root);
  const { db } = t.p.ctx;
  assert.deepEqual(waiting(db), wanted);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  assert.throws(() => db.exec("INSERT INTO mail_outbox (kind, user_id, next_at) VALUES ('new', 1, '')"), /CHECK/);
  assert.throws(() => db.exec("INSERT INTO mail_outbox (kind, user_id, ticket_id, project_id, since, next_at) VALUES ('new', 1, 1, 1, '', '')"), /CHECK/);
  const sent: string[] = [];
  t.p.mail.open = async () => ({ outdated: false, send: async (mail) => sent.push(mail.subject) as never, close: () => undefined });
  t.p.mail.repaired();
  while (waiting(db).length) await new Promise((resolve) => setTimeout(resolve, 1));
  assert.deepEqual(sent, ["[#1] No sound", "[#1] No sound"]);
  db.exec("INSERT INTO mail_outbox (kind, user_id, ticket_id, next_at) VALUES ('new', 1, 1, '2999-01-01')");
  assert.equal((waiting(db)[0] as { id: number }).id, 3);
  db.exec("DELETE FROM tickets");
  assert.equal(waiting(db).length, 0);

  const fresh = await startRond();
  assert.deepEqual(tables(db), tables(fresh.p.ctx.db));
  await fresh.stop();
  await t.stop();
});

test("a migration of the handbook or the tickets can come before it and after it", () => {
  const other = "ALTER TABLE tickets ADD COLUMN place TEXT;";
  const after = (...steps: [string[], string][]) => {
    const db = new Db(":memory:");
    migrate(db);
    for (const [list, scope] of steps) migrate(db, list, scope);
    return tables(db);
  };
  const all = [...MIGRATIONS, other];
  const [handbook, projects] = [[HANDBOOK_MIGRATIONS, "handbook"], [PROJECT_MIGRATIONS, "projects"]] as [string[], string][];
  assert.deepEqual(after([MIGRATIONS, "rond"], handbook!, projects!, [all, "rond"]), after([all, "rond"], handbook!, projects!));
});

test("a restore brings the projects back, and a number is never used again", async () => {
  const graph = await startGraphMock();
  Object.assign(process.env, { ROND_SSO_AUTHORITY: `${graph.base}/login`, ROND_GRAPH_URL: `${graph.base}/graph/v1.0`, ROND_GRAPH_BACKOFF_MS: "1" });
  graph.validRefresh.add("seed");
  let t = await startRond();
  try {
    const lead = somebody(t, "lead", ["lead"]);
    const fixer = somebody(t, "fixer", ["fixer"]);
    const { id } = await add(lead, "Laptops", { hidden: true });
    await edit(lead, id, { join: [fixer.id], about: "All of them" });
    await subtask(lead, id, "With a ticket", { ticketId: await report(fixer) });
    await say(fixer, id, "Which ones?");
    await ok(fixer("PUT", `/api/projects/${id}/vote`, { on: true }));
    const wanted = await read(lead, id);
    const target = t.p.backup.saveTarget({ name: "cloud", protocol: "onedrive", enabled: true, config: { tenant: "contoso", clientId: "app-1", folder: "rond", account: "a", refreshToken: "seed" } });
    const full = await t.p.backup.run(target, "full");
    await finish(lead, id);
    const later = await add(lead, "Later");
    await t.p.backup.prepareRestore(target, full.id);
    await t.p.server.close();
    t = await startRond(t.root);
    const headers = { cookie: `${SESSION_COOKIE}=${startSession(t.p.ctx.db, lead.id)}` }; // a restore signs everybody out
    assert.deepEqual((await t.p.server.inject({ method: "GET", url: `/api/projects/${id}`, headers })).json(), wanted);
    const made = await t.p.server.inject({ method: "POST", url: "/api/projects", headers, payload: { name: "New", column: "now", hidden: false } });
    assert.equal(made.json().id, later.id + 1);
  } finally {
    await t.stop();
    await graph.close();
  }
});

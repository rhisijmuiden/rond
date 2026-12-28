/** An update from 0.5.0, and a backup. */
import { Db, MIGRATIONS as PLATFORM, SESSION_COOKIE, Settings, migrate, openDb, startSession } from "@rond/platform";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { startGraphMock } from "../../../packages/platform/test/graph-mock.ts";
import { HANDBOOK_MIGRATIONS } from "../server/handbook/schema.ts";
import { PROJECT_MIGRATIONS } from "../server/projects/schema.ts";
import { MIGRATIONS } from "../server/schema.ts";
import { SOFTWARE_MIGRATIONS } from "../server/software/schema.ts";
import { ok, report, somebody, startRond, upload } from "./helpers.ts";
import { addSoftware, approve, at, idea, plan, read, say, software, vote } from "./proposals-world.ts";

const tables = (db: Db) => db.prepare("SELECT name, sql FROM sqlite_master ORDER BY name").all();

test("an update from 0.5.0 keeps the mail of tickets and projects that waits, and it goes out", async () => {
  const root = mkdtempSync(join(tmpdir(), "rond-test-"));
  mkdirSync(join(root, "data"));
  const before = openDb(join(root, "data"));
  migrate(before, PLATFORM);
  migrate(before, MIGRATIONS, "rond");
  migrate(before, HANDBOOK_MIGRATIONS, "handbook");
  migrate(before, PROJECT_MIGRATIONS, "projects");
  before.exec(`INSERT INTO users (username, password_hash, email, roles) VALUES ('ton', '!', 'ton@example.com', '["fixer"]');
    INSERT INTO tickets (title, body, category_id, reporter_id, created_at) VALUES ('No sound', 'x', 1, NULL, '2026-12-01T12:00:00.000Z');
    INSERT INTO ticket_messages (ticket_id, kind, internal, body, created_at) VALUES (1, 'reply', 0, 'Still nothing', '2026-12-01T12:00:00.000Z');
    INSERT INTO projects (name, column_name, position, hidden, created_at) VALUES ('Studio 1', 'now', 0, 0, '2026-12-01T12:00:00.000Z');
    INSERT INTO project_people (project_id, user_id, added_at) VALUES (1, 1, '2026-12-01T12:00:00.000Z');
    INSERT INTO mail_outbox (kind, user_id, ticket_id, message_id, project_id, since, attempts, next_at) VALUES
      ('new', 1, 1, NULL, NULL, NULL, 3, '2999-01-01T00:00:00.000Z'), ('answer', 1, 1, 1, NULL, NULL, 0, '2999-01-01T00:00:00.000Z'),
      ('project', 1, NULL, NULL, 1, '2026-12-01T12:00:00.000Z', 1, '2999-01-01T00:00:00.000Z')`);
  const waiting = (db: Db) => db.prepare("SELECT id, uid, kind, user_id, ticket_id, message_id, project_id, since, attempts, next_at FROM mail_outbox ORDER BY id").all();
  new Settings(before).set("mail", { enabled: true, host: "mail.example.com", fromAddress: "rond@example.com" }); // with mail off nothing waits
  const wanted = waiting(before);
  before.close();

  const t = await startRond(root);
  const { db } = t.p.ctx;
  assert.deepEqual(waiting(db), wanted);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  assert.throws(() => db.exec("INSERT INTO mail_outbox (kind, user_id, next_at) VALUES ('proposal', 1, '')"), /CHECK/);
  assert.throws(() => db.exec("INSERT INTO mail_outbox (kind, user_id, ticket_id, proposal_id, next_at) VALUES ('proposal', 1, 1, 1, '')"), /CHECK/);
  const sent: string[] = [];
  t.p.mail.open = async () => ({ outdated: false, send: async (mail) => sent.push(mail.subject) as never, close: () => undefined });
  t.p.mail.repaired();
  while (waiting(db).length) await new Promise((resolve) => setTimeout(resolve, 1));
  assert.deepEqual(sent.sort(), ["Someone asks you to join ‘Studio 1’", "[#1] No sound", "[#1] No sound"]);
  db.exec("INSERT INTO mail_outbox (kind, user_id, ticket_id, next_at) VALUES ('new', 1, 1, '2999-01-01')");
  assert.equal((waiting(db)[0] as { id: number }).id, 4, "a number is never used again");

  const fresh = await startRond();
  assert.deepEqual(tables(db), tables(fresh.p.ctx.db));
  await fresh.stop();
  await t.stop();
});

test("a migration of the tickets, the handbook or the projects can come before it and after it", () => {
  const more = ["ALTER TABLE tickets ADD COLUMN place TEXT;", "ALTER TABLE articles ADD COLUMN place TEXT;", "ALTER TABLE projects ADD COLUMN place TEXT;"];
  const lists: [string[], string][] = [[MIGRATIONS, "rond"], [HANDBOOK_MIGRATIONS, "handbook"], [PROJECT_MIGRATIONS, "projects"]];
  const longer = lists.map(([list, scope], i): [string[], string] => [[...list, more[i]!], scope]);
  const after = (...steps: [string[], string][]) => {
    const db = new Db(":memory:");
    migrate(db);
    for (const [list, scope] of steps) migrate(db, list, scope);
    // Which column came first says nothing.
    return (tables(db) as { name: string }[]).flatMap(({ name }) => (db.prepare("SELECT name, type FROM pragma_table_info(?) ORDER BY name").all(name) as object[]).map((c) => ({ table: name, ...c })));
  };
  assert.deepEqual(after(...lists, [SOFTWARE_MIGRATIONS, "software"], ...longer), after(...longer, [SOFTWARE_MIGRATIONS, "software"]));
});

test("a restore brings back the software, the ideas and the plans with their pictures, and a number is never used again", async () => {
  const graph = await startGraphMock();
  Object.assign(process.env, { ROND_SSO_AUTHORITY: `${graph.base}/login`, ROND_GRAPH_URL: `${graph.base}/graph/v1.0`, ROND_GRAPH_BACKOFF_MS: "1" });
  graph.validRefresh.add("seed");
  let t = await startRond();
  try {
    const [jan, lead, admin] = [somebody(t, "jan"), somebody(t, "lead", ["lead"]), somebody(t, "boss", ["admin"])];
    const { id: softwareId } = await addSoftware(lead, "Player", { categoryId: 1 });
    await report(jan, { softwareId });
    const [picture, sketch] = [await upload(jan), await upload(lead)];
    const first = await idea(jan, "Louder", { softwareId, attachmentIds: [picture] });
    await vote(jan, first.id, "up");
    await say(jan, first.id, "Please");
    await approve(lead, first.id, { answer: "Yes" });
    const other = await plan(lead, "Buttons", { attachmentIds: [sketch] });
    await vote(jan, other.id, "up");
    const wanted = [await read(lead, first.id), await read(lead, other.id), { software: await software(lead) }];
    const target = t.p.backup.saveTarget({ name: "cloud", protocol: "onedrive", enabled: true, config: { tenant: "contoso", clientId: "app-1", folder: "rond", account: "a", refreshToken: "seed" } });
    const full = await t.p.backup.run(target, "full");
    await ok(admin("DELETE", at(first.id)));
    await ok(admin("DELETE", `/api/software/${softwareId}`));
    const later = await idea(jan, "Later", { attachmentIds: [await upload(jan)] });
    await t.p.backup.prepareRestore(target, full.id);
    await t.p.server.close();
    t = await startRond(t.root);
    const headers = { cookie: `${SESSION_COOKIE}=${startSession(t.p.ctx.db, lead.id)}` }; // a restore signs everybody out
    const get = async (url: string) => (await t.p.server.inject({ method: "GET", url, headers })).json();
    assert.deepEqual([await get(at(first.id)), await get(at(other.id)), await get("/api/software")], wanted);
    assert.deepEqual(readdirSync(join(t.p.ctx.config.dataDir, "attachments")).sort(), [picture, sketch].sort());
    const made = await t.p.server.inject({ method: "POST", url: "/api/proposals", headers, payload: { kind: "idea", title: "New", why: "x" } });
    assert.equal(made.json().id, later.id + 1);
  } finally {
    await t.stop();
    await graph.close();
  }
});

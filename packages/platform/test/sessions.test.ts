/** Sessions: only a hash is stored, they end after 12 hours without use or 7 days (administrators: 1 day), and using one hardly writes. */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { ADMIN_SESSION_MAX_MS, SESSION_IDLE_MS, SESSION_MAX_MS, endSession, endSessionsOf, migrate, openDb, sessionUser, startSession, type Db } from "../src/index.ts";
import { ADMIN, browser, startTestPlatform } from "./helpers.ts";

const HOUR = 60 * 60_000;
const T0 = Date.parse("2026-12-01T08:00:00Z");

const dir = mkdtempSync(join(tmpdir(), "rond-sessions-"));
let db: Db;
test.beforeEach(() => {
  db = openDb(mkdtempSync(join(dir, "db-")));
  migrate(db);
  for (const name of ["jan", "piet"]) db.prepare("INSERT INTO users (username, password_hash) VALUES (?, '!')").run(name);
});
test.afterEach(() => db.close());
test.after(() => rmSync(dir, { recursive: true, force: true }));

const changes = () => (db.prepare("SELECT total_changes() AS n").get() as { n: number }).n;
const count = () => (db.prepare("SELECT COUNT(*) AS n FROM sessions").get() as { n: number }).n;

test("the database never holds the token itself", () => {
  const token = startSession(db, 1, T0);
  const row = db.prepare("SELECT * FROM sessions").get() as Record<string, unknown>;
  assert.match(String(row.token_hash), /^[0-9a-f]{64}$/);
  assert.ok(!JSON.stringify(row).includes(token));
  assert.equal(sessionUser(db, token, T0)?.username, "jan");
  assert.equal(sessionUser(db, String(row.token_hash), T0), undefined, "the stored value is no use to sign in with");
});

test("ends after 12 hours without use; use moves the end forward", () => {
  const token = startSession(db, 1, T0);
  assert.ok(sessionUser(db, token, T0 + 11 * HOUR));
  assert.ok(sessionUser(db, token, T0 + 22 * HOUR));
  assert.equal(sessionUser(db, token, T0 + 34 * HOUR), undefined);
});

test("ends 7 days after signing in, also when it is used all the time", () => {
  const token = startSession(db, 1, T0);
  let now = T0;
  while (now + 6 * HOUR < T0 + SESSION_MAX_MS) assert.ok(sessionUser(db, token, (now += 6 * HOUR)));
  assert.ok(sessionUser(db, token, T0 + SESSION_MAX_MS - 1));
  assert.equal(sessionUser(db, token, T0 + SESSION_MAX_MS), undefined);
});

test("an administrator is signed out after a day, also when the role came later", () => {
  const token = startSession(db, 1, T0);
  for (let now = T0; now < T0 + 48 * HOUR; now += 6 * HOUR) assert.ok(sessionUser(db, token, now));
  db.prepare(`UPDATE users SET roles = '["admin"]' WHERE id = 1`).run();
  assert.equal(sessionUser(db, token, T0 + 48 * HOUR), undefined);

  const fresh = startSession(db, 1, T0);
  for (let now = T0; now < T0 + ADMIN_SESSION_MAX_MS; now += 6 * HOUR) assert.ok(sessionUser(db, fresh, now));
  assert.equal(sessionUser(db, fresh, T0 + ADMIN_SESSION_MAX_MS), undefined);
});

test("at most one write a minute, for the session and for last seen", () => {
  const token = startSession(db, 1, T0);
  const before = changes();
  for (let s = 0; s < 60; s++) sessionUser(db, token, T0 + s * 1000);
  assert.equal(changes(), before);
  sessionUser(db, token, T0 + 60_000);
  assert.equal(changes(), before + 2);
  for (let s = 61; s < 120; s++) sessionUser(db, token, T0 + s * 1000);
  assert.equal(changes(), before + 2);
  assert.equal((db.prepare("SELECT last_seen_at FROM users WHERE id = 1").get() as { last_seen_at: string }).last_seen_at, "2026-12-01T08:01:00.000Z");
  // Two devices: the one does not keep the other from moving on.
  const phone = startSession(db, 1, T0 + 120_000);
  sessionUser(db, phone, T0 + 11 * HOUR);
  sessionUser(db, token, T0 + 11 * HOUR);
  assert.ok(sessionUser(db, token, T0 + 20 * HOUR) && sessionUser(db, phone, T0 + 20 * HOUR));
});

test("signing out: one session, all of a user, all but this one; old ones are cleared at the next sign-in", () => {
  const [a, b, c] = [startSession(db, 1, T0), startSession(db, 1, T0), startSession(db, 2, T0)];
  endSession(db, a);
  assert.equal(sessionUser(db, a, T0), undefined);
  const d = startSession(db, 1, T0);
  endSessionsOf(db, 1, b);
  assert.deepEqual([!!sessionUser(db, b, T0), !!sessionUser(db, d, T0), !!sessionUser(db, c, T0)], [true, false, true]);
  endSessionsOf(db, 1);
  assert.equal(sessionUser(db, b, T0), undefined);
  startSession(db, 1, T0 + SESSION_IDLE_MS);
  assert.equal(count(), 1);
});

test("deleting a user ends the sessions", () => {
  const token = startSession(db, 1, T0);
  db.prepare("DELETE FROM users WHERE id = 1").run();
  assert.equal(sessionUser(db, token, T0), undefined);
  assert.equal(count(), 0);
});

test("the same SQL is prepared once", () => {
  assert.equal(db.prepare("SELECT 1 AS n"), db.prepare("SELECT 1 AS n"));
  // Many different texts do not pile up, and statements still in someone's hands keep working.
  const first = db.prepare("SELECT 0 AS n");
  for (let i = 1; i < 2000; i++) db.prepare(`SELECT ${i} AS n`);
  assert.deepEqual({ ...first.get() }, { n: 0 });
  assert.notEqual(db.prepare("SELECT 0 AS n"), first);
});

test("signing out ends the session and leaves the cookie alone: by then it can be the one of the next person", async () => {
  const t = await startTestPlatform();
  try {
    const b = browser(t.p);
    await b("POST", "/api/auth/login", ADMIN);
    const { status, headers } = await b("POST", "/api/auth/logout");
    assert.deepEqual([status, headers["set-cookie"], b.cookies.size], [200, undefined, 1]);
    assert.equal((await b("GET", "/api/system/info")).status, 401);
    assert.equal((await b("GET", "/api/auth/status")).body.user, null);
  } finally {
    await t.stop();
  }
});

test("the cookie outlives the 12 hours, so the server decides", async () => {
  const t = await startTestPlatform();
  try {
    const b = browser(t.p);
    const cookie = String((await b("POST", "/api/auth/login", ADMIN)).headers["set-cookie"]);
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /SameSite=Strict/);
    assert.equal(Number(/Max-Age=(\d+)/.exec(cookie)![1]), SESSION_MAX_MS / 1000);
    t.p.ctx.db.prepare("UPDATE sessions SET expires_at = ?").run(Date.now() - 1);
    assert.equal((await b("GET", "/api/system/info")).status, 401);
  } finally {
    await t.stop();
  }
});

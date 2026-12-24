/** The backup engine and its routes when things go wrong or change: stops halfway, moved locations, damaged archives, wrong schedules. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { applyPendingRestore, parseTimeZone, type BackupMeta } from "../src/index.ts";
import { BackupScheduler } from "../src/backup/routes.ts";
import { _clearOneDriveTokenCache } from "../src/backup/targets/onedrive.ts";
import { startGraphMock, type GraphMock } from "./graph-mock.ts";
import { ADMIN, browser, signedIn, startTestPlatform, type TestPlatform } from "./helpers.ts";

let graph: GraphMock;
let t: TestPlatform;
let admin: ReturnType<typeof browser>;
const media = mkdtempSync(join(tmpdir(), "rond-media-"));

test.before(async () => {
  graph = await startGraphMock();
  process.env.ROND_SSO_AUTHORITY = `${graph.base}/login`;
  process.env.ROND_GRAPH_URL = `${graph.base}/graph/v1.0`;
  process.env.ROND_GRAPH_BACKOFF_MS = "1";
});
test.after(async () => {
  await graph.close();
  rmSync(media, { recursive: true, force: true });
});
test.beforeEach(async () => {
  graph.files.clear();
  graph.folders = new Set([""]);
  graph.validRefresh.add("seed");
  _clearOneDriveTokenCache();
  writeFileSync(join(media, "photo.txt"), "photo");
  t = await startTestPlatform({ backupSources: () => ({ media }) });
  admin = await signedIn(t.p);
});
test.afterEach(() => t.stop());

const addTarget = (name = "cloud", enabled = true) =>
  t.p.backup.saveTarget({ name, protocol: "onedrive", enabled, config: { tenant: "contoso", clientId: "app-1", folder: name, account: "a", refreshToken: "seed" } });
const row = (id: string) => t.p.ctx.db.prepare("SELECT status, error, kind, manifest FROM backup_runs WHERE id = ?").get(id) as Record<string, string | null>;

test("a restore signs everybody out and leaves no backup that is still running", async () => {
  const id = addTarget();
  const full = await t.p.backup.run(id, "full");
  assert.equal((await admin("GET", "/api/system/info")).status, 200);
  await t.p.backup.prepareRestore(id, full.id);
  await t.p.server.close();
  applyPendingRestore(t.p.ctx.config.dataDir, t.p.ctx.config.confDir, () => undefined);
  const db = new DatabaseSync(join(t.p.ctx.config.dataDir, "app.db"));
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM users").get()!.n, 1);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sessions").get()!.n, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM backup_runs").get()!.n, 0);
  db.close();
});

test("the archive has the files themselves, not the links used to pack them", async () => {
  const id = addTarget();
  writeFileSync(join(media, "big.bin"), Buffer.alloc(3 * 1024 * 1024 + 7, "x"));
  mkdirSync(join(media, "sub"), { recursive: true });
  writeFileSync(join(media, "sub", "a 'quoted' név.txt"), "inside");
  const { remoteName } = await t.p.backup.run(id, "full");
  const { list } = await import("tar");
  const file = join(t.root, "check.tar.gz");
  writeFileSync(file, graph.files.get(`cloud/${remoteName}`)!);
  const types: Record<string, string> = {};
  await list({ file, onReadEntry: (e) => void (types[e.path] = `${e.type} ${e.size}`) });
  assert.equal(types["./files/media/big.bin"], `File ${3 * 1024 * 1024 + 7}`);
  assert.equal(types["./files/media/sub/a 'quoted' név.txt"], "File 6");
  assert.ok(types["./db/app.db"]!.startsWith("File "));
  assert.ok(!Object.values(types).some((v) => v.startsWith("SymbolicLink")));
  assert.equal(readFileSync(join(media, "photo.txt"), "utf8"), "photo", "clearing up does not touch the source");
});

test("a location that is gone does not block later backups", async () => {
  await assert.rejects(t.p.backup.run(99, "full"), { code: "not_found" });
  assert.equal(t.p.backup.isRunning, false);
  const id = addTarget();
  assert.equal((await t.p.backup.run(id, "full")).kind, "full");
  await assert.rejects(Promise.all([t.p.backup.run(id, "full"), t.p.backup.run(id, "full")]), { code: "backup_running" });
});

test("incremental needs a full backup in the same place; only the newest manifest is kept", async () => {
  const id = addTarget();
  const first = await t.p.backup.run(id, "incremental");
  assert.equal(first.kind, "full", "nothing to build on yet");
  const second = await t.p.backup.run(id, "incremental");
  assert.equal(second.kind, "incremental");
  assert.equal(row(first.id).manifest, null);
  assert.ok(row(second.id).manifest);

  const target = t.p.backup.getTarget(id);
  t.p.backup.saveTarget({ ...target, config: { ...target.config, folder: "elsewhere" } });
  const moved = await t.p.backup.run(id, "incremental");
  assert.equal(moved.kind, "full");
  assert.deepEqual((await t.p.backup.listRemote(id)).map((b) => b.id), [moved.id]);
});

test("after a stop halfway a backup: the run has failed and its files are gone", async () => {
  const id = addTarget();
  const left = join(t.p.ctx.config.dataDir, ".backup-abc");
  mkdirSync(left);
  writeFileSync(join(left, "big.tar.gz"), "x");
  t.p.ctx.db.prepare("INSERT INTO backup_runs (id, target_id, kind, status, started_at) VALUES ('stopped', ?, 'full', 'running', '2026-12-01T03:00:00Z')").run(id);
  await t.p.server.close();
  const again = await startTestPlatform({ root: t.root });
  assert.equal(existsSync(left), false);
  const run = again.p.ctx.db.prepare("SELECT status, error, finished_at FROM backup_runs WHERE id = 'stopped'").get() as Record<string, string>;
  assert.equal(run.status, "failed");
  assert.match(run.error!, /restart/);
  assert.ok(run.finished_at);
  await again.p.server.close();
});

test("the schedule skips locations that are off or deleted", async () => {
  const [on, off, gone] = [addTarget("on"), addTarget("off", false), addTarget("gone")];
  await admin("DELETE", `/api/backup/targets/${gone}`);
  await admin("PUT", "/api/backup/schedule", { enabled: false, targetIds: [off, gone, on] });
  const mails: string[] = [];
  const mail = { alert: async (subject: string) => void mails.push(subject) } as unknown as typeof t.p.mail;
  await new BackupScheduler(t.p.ctx, t.p.backup, mail).runAll("full");
  const runs = t.p.backup.listRuns() as { targetId: number; status: string }[];
  assert.deepEqual(runs.map((r) => [r.targetId, r.status]), [[on, "success"]]);
  assert.deepEqual(mails, []);
});

test("schedule: no incremental backup at the moment of the full one", () => {
  const scheduler = new BackupScheduler(t.p.ctx, t.p.backup, t.p.mail);
  // Sunday 27 December 2026, 3:00 in Amsterdam.
  const sunday = Date.parse("2026-12-27T02:00:00Z");
  assert.equal(scheduler.isMomentOf("0 3 * * 0", sunday), true);
  assert.equal(scheduler.isMomentOf("0 3 * * 0", sunday + 59_000), true);
  assert.equal(scheduler.isMomentOf("0 3 * * 0", sunday + 60_000), false);
  assert.equal(scheduler.isMomentOf("0 3 * * 0", sunday - 1000), false);
  assert.equal(scheduler.isMomentOf("0 3 * * 0", sunday + 24 * 3600_000), false);
});

test("schedule: a wrong moment is refused, times are in the configured zone", async () => {
  const good = { enabled: true, targetIds: [], fullCron: "0 3 * * 0", incrementalCron: "30 2 * * 1-6" };
  const saved = await admin("PUT", "/api/backup/schedule", { ...good, timeZone: "America/New_York", nextRuns: [] });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.timeZone, "Europe/Amsterdam", "comes from the server, not from the page");
  assert.deepEqual(saved.body, (await admin("GET", "/api/backup/schedule")).body);
  const local = (iso: string) => new Intl.DateTimeFormat("nl-NL", { timeZone: "Europe/Amsterdam", weekday: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
  assert.match(local(saved.body.nextRuns[0]), /^zo.*03:00$/);
  assert.match(local(saved.body.nextRuns[1]), /02:30$/);

  for (const bad of ["every night", "", "0 3 * *", "61 3 * * 0"]) {
    for (const field of ["fullCron", "incrementalCron"]) {
      const res = await admin("PUT", "/api/backup/schedule", { ...good, [field]: bad });
      assert.deepEqual([res.status, res.body.error], [400, "cron_invalid"], `${field}: ${bad}`);
      assert.ok(res.body.message);
    }
  }
  assert.equal((await admin("GET", "/api/backup/schedule")).body.fullCron, good.fullCron, "the old schedule stays");
});

test("time zone: TZ when it is a zone, otherwise Europe/Amsterdam", () => {
  assert.equal(parseTimeZone(undefined), "Europe/Amsterdam");
  assert.equal(parseTimeZone(" "), "Europe/Amsterdam");
  assert.equal(parseTimeZone("Europe/Brussels"), "Europe/Brussels");
  assert.equal(parseTimeZone("UTC"), "UTC");
  assert.equal(parseTimeZone(":/etc/localtime"), "Europe/Amsterdam");
});

test("routes: clear codes when the location cannot be used", async () => {
  assert.equal((await admin("GET", "/api/backup/remote/99")).body.error, "not_found");
  assert.equal((await admin("POST", "/api/backup/run", { targetId: 99, kind: "full" })).status, 404);

  const id = addTarget();
  const full = await t.p.backup.run(id, "full");
  graph.validRefresh.clear();
  _clearOneDriveTokenCache();
  for (const [method, url, body] of [["GET", `/api/backup/remote/${id}`, undefined], ["POST", "/api/backup/restore", { targetId: id, backupId: full.id }]] as const) {
    const res = await admin(method, url, body);
    assert.deepEqual([res.status, res.body.error], [502, "target_unreachable"], url);
    assert.match(res.body.message, /connect OneDrive again/);
  }
  const smb = t.p.backup.saveTarget({ name: "nas", protocol: "ftp", enabled: true, config: { host: "127.0.0.1", port: 1 } });
  const res = await admin("GET", `/api/backup/remote/${smb}`);
  assert.deepEqual([res.status, res.body.error], [502, "target_unreachable"]);
  assert.match(res.body.message, /ECONNREFUSED/);
});

test("routes: a chain with a gap or a damaged archive is refused and the data stays", async () => {
  const id = addTarget();
  const full = await t.p.backup.run(id, "full");
  const incr = await t.p.backup.run(id, "incremental");
  const restore = (backupId: string) => admin("POST", "/api/backup/restore", { targetId: id, backupId });
  const pending = () => existsSync(join(t.p.ctx.config.dataDir, "restore-pending.json"));
  const name = `cloud/${full.remoteName}`;
  const archive = graph.files.get(name)!;

  graph.files.set(name, archive.subarray(0, archive.length / 2));
  assert.deepEqual([(await restore(incr.id)).body.error, pending()], ["backup_damaged", false]);

  // A sound archive around a broken database.
  const tar = await import("tar");
  const work = mkdtempSync(join(tmpdir(), "rond-broken-"));
  writeFileSync(join(work, "a.tar.gz"), archive);
  await tar.extract({ file: join(work, "a.tar.gz"), cwd: work });
  writeFileSync(join(work, "db", "app.db"), "this is not a database, but it is long enough to look like one".repeat(20));
  await tar.create({ gzip: true, file: join(work, "b.tar.gz"), cwd: work }, ["db", "conf", "files", "rond-backup.json"]);
  graph.files.set(name, readFileSync(join(work, "b.tar.gz")));
  rmSync(work, { recursive: true, force: true });
  assert.deepEqual([(await restore(full.id)).body.error, pending()], ["backup_damaged", false]);

  graph.files.delete(name);
  assert.deepEqual([(await restore(incr.id)).body.error, pending()], ["backup_incomplete", false]);
  assert.equal(t.p.backup.isRunning, false);
  assert.equal((await browser(t.p)("POST", "/api/auth/login", ADMIN)).status, 200);
});

test("the list survives strange files in the folder", async () => {
  const id = addTarget();
  const { id: runId, remoteName } = await t.p.backup.run(id, "full");
  graph.files.set("cloud/half.tar.gz", Buffer.from("x"));
  graph.files.set("cloud/half.tar.gz.json", Buffer.from('{"format":1,"id"'));
  graph.files.set("cloud/holiday photo.jpg", Buffer.from("x"));
  assert.deepEqual((await t.p.backup.listRemote(id)).map((b) => b.id), [runId]);
  const meta = JSON.parse(graph.files.get(`cloud/${remoteName}.json`)!.toString()) as BackupMeta;
  assert.ok(Object.keys(meta.manifest).includes("files/media/photo.txt"));
});

/** Unpacks the archive of a backup, lets `change` work on it, and puts it back in the location. */
async function tamper(remoteName: string, change: (tree: string) => void) {
  const work = mkdtempSync(join(tmpdir(), "rond-tamper-"));
  const [file, tree] = [join(work, "a.tar.gz"), join(work, "tree")];
  mkdirSync(tree);
  writeFileSync(file, graph.files.get(`cloud/${remoteName}`)!);
  execFileSync("tar", ["-xzf", file, "-C", tree]);
  change(tree);
  execFileSync("tar", ["-czf", file, "-C", tree, "."]);
  graph.files.set(`cloud/${remoteName}`, readFileSync(file));
  rmSync(work, { recursive: true, force: true });
}
const editMeta = (remoteName: string, patch: object) => {
  const name = `cloud/${remoteName}.json`;
  graph.files.set(name, Buffer.from(JSON.stringify({ ...JSON.parse(graph.files.get(name)!.toString()), ...patch })));
};

test("a made-up archive cannot reach outside the restore folder and leaves nothing behind", async () => {
  const id = addTarget();
  const { id: runId, remoteName } = await t.p.backup.run(id, "full");
  const original = graph.files.get(`cloud/${remoteName}`)!;
  const { dataDir } = t.p.ctx.config;
  writeFileSync(join(dataDir, "victim.txt"), "keep me");
  // Three links that lead to the data folder, and a list of deleted files that goes through them.
  editMeta(remoteName, { deleted: ["out/victim.txt"] });
  for (const change of [
    (tree: string) => {
      mkdirSync(join(tree, "a/b/c"), { recursive: true });
      symlinkSync("../../..", join(tree, "a/b/c/up"));
      symlinkSync("a/b/c/up/../..", join(tree, "out"));
    },
    (tree: string) => symlinkSync("db", join(tree, "inside")),
    (tree: string) => linkSync(join(tree, "db/app.db"), join(tree, "hard")),
    (tree: string) => rmSync(join(tree, "conf"), { recursive: true }),
  ]) {
    graph.files.set(`cloud/${remoteName}`, original);
    await tamper(remoteName, change);
    await assert.rejects(t.p.backup.prepareRestore(id, runId), { code: "backup_damaged" });
    assert.equal(readFileSync(join(dataDir, "victim.txt"), "utf8"), "keep me");
    assert.deepEqual([existsSync(join(dataDir, "restore")), existsSync(join(dataDir, "restore-pending.json"))], [false, false]);
  }
});

test("retention only deletes the archive that the description belongs to", async () => {
  const id = addTarget();
  await admin("PUT", "/api/backup/schedule", { targetIds: [], retentionFull: 1 });
  const first = await t.p.backup.run(id, "full");
  graph.files.set("precious.txt", Buffer.from("of someone else"));
  editMeta(first.remoteName, { archive: "../precious.txt" });
  const removed: string[] = [];
  const target = t.p.backup.target(t.p.backup.getTarget(id));
  t.p.backup.target = () => Object.assign(target, { remove: async (name: string) => void removed.push(name) });
  const second = await t.p.backup.run(id, "full");
  assert.deepEqual(removed, []);
  editMeta(first.remoteName, { archive: first.remoteName });
  await t.p.backup.run(id, "full");
  assert.deepEqual(removed.sort(), [first, second].flatMap((b) => [b.remoteName, `${b.remoteName}.json`]).sort());
});

test("retention leaves the backups of another installation in the same folder alone", async () => {
  const id = addTarget();
  await admin("PUT", "/api/backup/schedule", { targetIds: [], retentionFull: 1 });
  const other = await t.p.backup.run(id, "full");
  editMeta(other.remoteName, { host: "another-machine" });
  const mine = await t.p.backup.run(id, "full");
  await t.p.backup.run(id, "full");
  const names = (await t.p.backup.listRemote(id)).map((b) => b.archive);
  assert.equal(names.length, 2);
  assert.ok(names.includes(other.remoteName) && !names.includes(mine.remoteName));
});

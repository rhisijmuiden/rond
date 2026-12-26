/** The backup engine and its routes when things go wrong or change: stops halfway, moved locations, damaged archives, wrong schedules. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs, { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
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

test("the first backup after a restore is a full one: retention can have removed what it would build on", async () => {
  const id = addTarget();
  await admin("PUT", "/api/backup/schedule", { targetIds: [], retentionFull: 1 });
  await t.p.backup.run(id, "full");
  const { id: backupId } = await t.p.backup.run(id, "full"); // the first one goes, but the database in this one still has it
  await t.p.backup.prepareRestore(id, backupId);
  await t.p.server.close();
  t = await startTestPlatform({ root: t.root, backupSources: () => ({ media }) });
  const next = await t.p.backup.run(id, "incremental");
  assert.equal(next.kind, "full");
  await t.p.backup.prepareRestore(id, next.id);
});

test("an archive goes away again when its description does not get there", async () => {
  const id = addTarget();
  const target = t.p.backup.target(t.p.backup.getTarget(id));
  const upload = target.upload.bind(target);
  t.p.backup.target = () => Object.assign(target, { upload: async (file: string, name: string) => (name.endsWith(".json") ? Promise.reject(new Error("no connection")) : upload(file, name)) });
  await assert.rejects(t.p.backup.run(id, "full"), /no connection/);
  assert.deepEqual([...graph.files.keys()], []);
});

test("half a file that a stop left at the location goes before the next backup, and no other name does", async () => {
  const id = addTarget();
  const own = `cloud/testapp_${t.p.ctx.config.hostname}`;
  const [full, incr] = ["_20261224T020000Z_full_0a1b2c3d.tar.gz", "_20261225T020000Z_incr_ffffffff.tar.gz"];
  const others = [
    `${own}_2${full}.part`, // of a computer that is called that
    `cloud/testapp_elsewhere${full}.part`,
    `cloud/other_${t.p.ctx.config.hostname}${full}.part`,
    `${own}${incr}`,
    `${own}_notes.tar.gz.part`,
    "cloud/holiday.part",
  ];
  for (const name of [`${own}${full}.part`, `${own}${full}.json.part`, `${own}${incr}.part`, ...others]) graph.files.set(name, Buffer.from("x"));
  const target = t.p.backup.target(t.p.backup.getTarget(id));
  const list = target.list.bind(target);
  const seen: unknown[] = [];
  t.p.backup.target = () => Object.assign(target, { list: () => (seen.push(...t.p.backup.listRuns()), list()) });
  const { remoteName } = await t.p.backup.run(id, "full");
  assert.deepEqual([...graph.files.keys()].sort(), [...others, `cloud/${remoteName}`, `cloud/${remoteName}.json`].sort());
  assert.equal((seen[0] as { status: string }).status, "running", "the page shows the run while the location is still answering");
});

test("a location that gives no list or keeps half a file does not stop a backup", async () => {
  const id = addTarget();
  await t.p.backup.run(id, "full");
  const halves = ["0a1b2c3d", "ffffffff"].map((end) => `testapp_${t.p.ctx.config.hostname}_20261224T020000Z_full_${end}.tar.gz.part`);
  for (const name of halves) graph.files.set(`cloud/${name}`, Buffer.from("x"));
  const target = t.p.backup.target(t.p.backup.getTarget(id));
  const [list, remove] = [target.list.bind(target), target.remove.bind(target)];
  const logged: unknown[] = [];
  t.p.ctx.log.warn = ((about: { name?: string }) => void logged.push(about.name)) as typeof t.p.ctx.log.warn;
  const refuse = () => Promise.reject(new Error("not allowed"));

  t.p.backup.target = () => Object.assign(target, { list: refuse });
  assert.equal((await t.p.backup.run(id, "incremental")).kind, "incremental");
  t.p.backup.target = () => Object.assign(target, { list, remove: (name: string) => (name === halves[0] ? refuse() : remove(name)) });
  assert.equal((await t.p.backup.run(id, "incremental")).kind, "incremental");
  assert.deepEqual(logged, [undefined, halves[0]]);
  assert.deepEqual(halves.map((name) => graph.files.has(`cloud/${name}`)), [true, false], "the other one is gone");
});

test("an incremental backup becomes a full one when the location has lost a file it builds on", async () => {
  const id = addTarget();
  const run = (kind: "full" | "incremental") => t.p.backup.run(id, kind);
  // The full one, one in between, and the description of the last one.
  for (const [nr, end] of [[0, ""], [1, ""], [2, ".json"]] as const) {
    const chain = [await run("full"), await run("incremental"), await run("incremental")];
    assert.deepEqual(chain.map((r) => r.kind), ["full", "incremental", "incremental"]);
    graph.files.delete(`cloud/${chain[nr]!.remoteName}${end}`);
    const next = await run("incremental");
    const { kind, parentId, baseId } = (t.p.backup.listRuns() as Record<string, unknown>[])[0]!;
    assert.deepEqual([next.kind, kind, parentId, baseId], ["full", "full", null, next.id], `without ${nr}${end}`);
  }
  // One that failed never had a file there.
  const target = t.p.backup.target(t.p.backup.getTarget(id));
  const upload = target.upload.bind(target);
  t.p.backup.target = () => Object.assign(target, { upload: () => Promise.reject(new Error("no connection")) });
  await assert.rejects(run("incremental"), /no connection/);
  t.p.backup.target = () => Object.assign(target, { upload });
  const last = await run("incremental");
  assert.equal(last.kind, "incremental", "and then it goes on as usual");
  await t.p.backup.prepareRestore(id, last.id);
});

test("after a stop halfway a backup or restore: the run has failed and the files are gone", async () => {
  const id = addTarget();
  const { dataDir } = t.p.ctx.config;
  for (const left of [".backup-abc", "restore/tree"]) {
    mkdirSync(join(dataDir, left), { recursive: true });
    writeFileSync(join(dataDir, left, "big.tar.gz"), "x");
  }
  t.p.ctx.db.prepare("INSERT INTO backup_runs (id, target_id, kind, status, started_at) VALUES ('stopped', ?, 'full', 'running', '2026-12-01T03:00:00Z')").run(id);
  await t.p.server.close();
  const again = await startTestPlatform({ root: t.root });
  assert.deepEqual(readdirSync(dataDir).filter((name) => /backup|restore/.test(name)), []);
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

test("the schedule only says when the next backup is while there is a location for it, and which one failed last", async () => {
  const [first, second] = [addTarget("first"), addTarget("second", false)];
  const save = (targetIds: number[]) => admin("PUT", "/api/backup/schedule", { enabled: true, targetIds });
  const get = async () => (await admin("GET", "/api/backup/schedule")).body as { targetIds: number[]; nextRuns: string[]; failedAt: string | null };
  assert.deepEqual([(await save([])).body.nextRuns, (await save([second])).body.nextRuns], [[], []], "nothing chosen, or only one that is off");
  assert.equal((await save([first, second])).body.nextRuns.length, 2);

  graph.validRefresh.clear();
  _clearOneDriveTokenCache();
  await assert.rejects(t.p.backup.run(first, "full"));
  const { startedAt } = (t.p.backup.listRuns() as { startedAt: string }[])[0]!;
  assert.equal((await get()).failedAt, startedAt);
  t.p.ctx.db.prepare("INSERT INTO backup_runs (id, target_id, kind, status, started_at) VALUES ('busy', ?, 'full', 'running', '2999-01-01T00:00:00.000Z')").run(first);
  assert.equal((await get()).failedAt, startedAt, "nobody knows yet how the one that is running ends");
  t.p.ctx.db.prepare("DELETE FROM backup_runs WHERE id = 'busy'").run();
  assert.equal((await save([second])).body.failedAt, null, "not for a location that is not in use");
  await save([first]);
  graph.validRefresh.add("seed");
  await t.p.backup.run(first, "full");
  assert.equal((await get()).failedAt, null, "the next one worked");

  await admin("DELETE", `/api/backup/targets/${first}`);
  assert.deepEqual([(await get()).targetIds, (await get()).nextRuns], [[], []]);
});

test("the mail about a backup says which location it was, in both languages", async () => {
  const good = addTarget("Studio");
  const bad = t.p.backup.saveTarget({ name: "Attic", protocol: "onedrive", enabled: true, config: { tenant: "contoso", clientId: "app-1", folder: "attic", refreshToken: "gone" } });
  await admin("PUT", "/api/backup/schedule", { enabled: false, targetIds: [good, bad], notifyOnSuccess: true });
  const mails: string[] = [];
  const mail = { alert: async (subject: string, text: string) => void mails.push(`${subject}\n${text}`) } as unknown as typeof t.p.mail;
  await new BackupScheduler(t.p.ctx, t.p.backup, mail).runAll("incremental"); // the first one is always full
  assert.equal(mails.length, 2);
  assert.match(mails[0]!, /^Backup done \/ Back-up gelukt\nThe full backup to Studio is done: \S+_full_\S+\nDe volledige back-up naar Studio is gelukt: \S+_full_\S+$/);
  assert.match(mails[1]!, /^Backup failed \/ Back-up mislukt\nThe incremental backup to Attic failed\.\nDe aanvullende back-up naar Attic is mislukt\.\n\nMicrosoft sign-in is no longer valid/);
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
  const good = { enabled: true, targetIds: [addTarget()], fullCron: "0 3 * * 0", incrementalCron: "30 2 * * 1-6" };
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

test("a stored password only goes to the server that it was saved for", async () => {
  const save = (input: object) => admin("POST", "/api/backup/targets", input);
  const { body: nas } = await save({ name: "nas", protocol: "ftps", config: { host: "nas.example.com", port: 21, password: "s3cret-pass" } });
  for (const [protocol, change] of [["ftps", { host: "nas.example.net" }], ["ftps", { port: 990 }], ["ftp", {}], ["scp", { username: "rond", authMethod: "password" }]] as const) {
    const input = { ...nas, protocol, config: { ...nas.config, ...change } };
    assert.deepEqual((await admin("POST", "/api/backup/targets/test", input)).body, { ok: false, error: "secret_needed" }, JSON.stringify(input));
    const { status, body } = await save(input);
    assert.deepEqual([status, body.error], [400, "secret_needed"], JSON.stringify(input));
  }
  await save({ ...nas, config: { ...nas.config, directory: "/elsewhere" } });
  assert.deepEqual(t.p.backup.getTarget(nas.id).config, { host: "nas.example.com", port: 21, password: "s3cret-pass", directory: "/elsewhere" });

  // A key never leaves, so it comes along. The password that nobody uses then does not.
  const { body: ssh } = await save({ name: "ssh", protocol: "scp", config: { host: "nas.example.com", username: "rond", authMethod: "key", privateKey: "the key", password: "s3cret-pass" } });
  await save({ ...ssh, config: { ...ssh.config, host: "nas.example.net" } });
  const { host, privateKey, password } = t.p.backup.getTarget(ssh.id).config;
  assert.deepEqual([host, privateKey, password], ["nas.example.net", "the key", ""]);
});

test("the same new location again is the one that is there: only the answer to the first time got lost", async () => {
  const studio = { name: "studio", protocol: "ftps", config: { host: "nas.example.com", port: 21, password: "s3cret-pass", directory: "/backups" } };
  const save = async (change: object = {}) => (await admin("POST", "/api/backup/targets", { ...studio, ...change })).body.id as number;
  const id = await save();
  assert.equal(await save(), id);
  for (const change of [{ name: "studio 2" }, { protocol: "ftp" }, { config: { ...studio.config, directory: "/elsewhere" } }, { config: { ...studio.config, password: "another-pass" } }])
    assert.notEqual(await save(change), id, JSON.stringify(change));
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

test("why a restore failed can be asked for afterwards, until the next one begins", async () => {
  const id = addTarget();
  const full = await t.p.backup.run(id, "full");
  const restore = () => admin("POST", "/api/backup/restore", { targetId: id, backupId: full.id });
  const state = async () => {
    const { running, restoreError } = (await admin("GET", "/api/backup/runs")).body;
    return [running, restoreError];
  };
  const logged: string[] = [];
  t.p.ctx.log.error = ((_about: unknown, text: string) => void logged.push(text)) as typeof t.p.ctx.log.error;
  assert.deepEqual(await state(), [false, null]);

  const name = `cloud/${full.remoteName}`;
  const archive = graph.files.get(name)!;
  graph.files.set(name, archive.subarray(0, archive.length / 2));
  const { message } = (await restore()).body;
  assert.ok(message);
  assert.deepEqual([await state(), logged], [[false, { error: "backup_damaged", message }], ["restore failed, nothing has changed"]]);

  graph.files.set(name, archive);
  const next = t.p.backup.prepareRestore(id, full.id);
  assert.equal((await restore()).body.error, "backup_running");
  assert.deepEqual(await state(), [true, null]);
  await next;
  assert.deepEqual(await state(), [true, null], "busy until Rond has started again");
  await assert.rejects(t.p.backup.run(id, "full"), { code: "backup_running" });
  assert.equal((await restore()).body.error, "backup_running");
  await t.p.server.close();
  assert.equal(applyPendingRestore(t.p.ctx.config.dataDir, t.p.ctx.config.confDir, () => undefined), true, "that second one did not touch what was ready");
});

test("a restore that has lost its database is skipped, and Rond starts with the data it has", async () => {
  const id = addTarget();
  const { id: backupId } = await t.p.backup.run(id, "full");
  await t.p.backup.prepareRestore(id, backupId);
  await t.p.server.close();
  const { dataDir, confDir } = t.p.ctx.config;
  rmSync(join(dataDir, "restore/tree/db/app.db"));
  rmSync(join(dataDir, "restore/tree/files/media/photo.txt"));
  const logged: string[] = [];
  assert.equal(applyPendingRestore(dataDir, confDir, (line) => logged.push(line)), false);
  assert.match(logged.join("\n"), /skipped/);
  assert.equal(existsSync(join(media, "photo.txt")), true);
  t = await startTestPlatform({ root: t.root });
  assert.deepEqual([row(backupId).status, readdirSync(dataDir).filter((name) => name.startsWith("restore"))], ["success", []]);
});

test("a backup of a newer version is refused before it is fetched", async () => {
  const id = addTarget();
  const { id: backupId, remoteName } = await t.p.backup.run(id, "full");
  editMeta(remoteName, { version: "99.1.0-test.2" });
  graph.files.set(`cloud/${remoteName}`, Buffer.from("fetching this would be backup_damaged"));
  const res = await admin("POST", "/api/backup/restore", { targetId: id, backupId });
  assert.deepEqual([res.status, res.body], [409, { error: "backup_newer", message: "99.1.0-test.2" }]);
});

test("a restore moves the app folders, and the next start finishes one that was interrupted", async (ctx) => {
  const { dataDir, confDir } = t.p.ctx.config;
  const { cpSync, renameSync } = fs;
  /** Replaces a function of node:fs for as long as `use` takes. */
  const withFs = (name: "cpSync" | "renameSync", replacement: (...args: Parameters<typeof cpSync>) => void, use: () => void) => {
    const { mock } = ctx.mock.method(fs, name, replacement);
    syncBuiltinESMExports();
    try {
      use();
    } finally {
      mock.restore();
      syncBuiltinESMExports();
    }
  };
  const apply = () => applyPendingRestore(dataDir, confDir, () => undefined);
  const names = () => (readdirSync(media, { recursive: true }) as string[]).sort();
  const id = addTarget();
  rmSync(media, { recursive: true });
  mkdirSync(join(media, "sub"), { recursive: true });
  for (const name of ["photo.txt", "sub/deep.txt"]) writeFileSync(join(media, name), "from the backup");
  const full = await t.p.backup.run(id, "full");
  const prepare = async () => {
    const engine = (t = await startTestPlatform({ root: t.root, backupSources: () => ({ media }) })).p.backup;
    writeFileSync(join(media, "later.txt"), "not in the backup");
    await engine.prepareRestore(id, full.id);
    await t.p.server.close();
    return statSync(join(dataDir, "restore/tree/files/media/photo.txt")).ino;
  };

  await t.p.server.close();
  const unpacked = await prepare();
  withFs(
    "renameSync",
    (from, to) => {
      renameSync(from, to);
      throw new Error("power cut");
    },
    () => assert.throws(apply, /power cut/),
  );
  assert.equal(apply(), true);
  assert.equal(statSync(join(media, "photo.txt")).ino, unpacked, "the file itself, so it never takes room twice");
  assert.deepEqual([names(), existsSync(join(dataDir, "restore"))], [["photo.txt", "sub", "sub/deep.txt"], false]);

  const onAnotherDisk = (use: () => void) =>
    withFs(
      "renameSync",
      () => {
        throw Object.assign(new Error("another disk"), { code: "EXDEV" });
      },
      use,
    );
  const complete = () => assert.deepEqual([names(), readFileSync(join(media, "sub/deep.txt"), "utf8")], [["photo.txt", "sub", "sub/deep.txt"], "from the backup"]);
  await prepare();
  onAnotherDisk(() => assert.equal(apply(), true));
  complete();

  for (const full of [confDir, media]) {
    await prepare();
    /** Node on a full disk: when it copies a folder without a filter, it leaves files that stop halfway and says nothing. */
    const copy: typeof cpSync = (from, to, options) => {
      if (to !== full) cpSync(from, to, options);
      else if (options?.filter) throw new Error("no space left");
    };
    onAnotherDisk(() => withFs("cpSync", copy, () => assert.throws(apply, /no space left/, full)));
    onAnotherDisk(() => assert.equal(apply(), true, "with room again, the next start does it"));
    complete();
  }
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

test("a description that is far too large is not fetched, and the others only take the room of one", async () => {
  const id = addTarget();
  const [large, ...others] = [await t.p.backup.run(id, "full"), await t.p.backup.run(id, "full"), await t.p.backup.run(id, "full")];
  const target = t.p.backup.target(t.p.backup.getTarget(id));
  const [list, download] = [target.list.bind(target), target.download.bind(target)];
  const fetched: string[] = [];
  t.p.backup.target = () =>
    Object.assign(target, {
      list: async () => (await list()).map((f) => (f.name === `${large!.remoteName}.json` ? { ...f, size: 64 * 1024 * 1024 + 1 } : f)),
      download: async (name: string, local: string) => {
        await download(name, local);
        fetched.push(name);
        assert.equal(readdirSync(dirname(local)).length, 1);
      },
    });
  assert.deepEqual((await t.p.backup.listRemote(id)).map((b) => b.id).sort(), others.map((b) => b.id).sort());
  assert.deepEqual(fetched.sort(), others.map((b) => `${b.remoteName}.json`).sort());
});

test("a restore never fills the disk: what does not fit is not fetched, and the archive itself counts when it is unpacked", async (ctx) => {
  const id = addTarget();
  const { id: backupId, remoteName } = await t.p.backup.run(id, "full");
  const { dataDir } = t.p.ctx.config;
  /** Tries it with so many bytes left on the disk. */
  const restore = async (left: () => number) => {
    const { mock } = ctx.mock.method(fs, "statfsSync", (() => ({ bavail: left(), bsize: 1 })) as never);
    syncBuiltinESMExports();
    try {
      return await t.p.backup.prepareRestore(id, backupId);
    } finally {
      mock.restore();
      syncBuiltinESMExports();
    }
  };
  const refused = { code: "backup_damaged", message: /free disk space/ };
  const name = `cloud/${remoteName}`;
  const archive = graph.files.get(name)!;

  graph.files.set(name, Buffer.alloc(archive.length)); // whoever fetches this has another reason to refuse it
  await assert.rejects(restore(() => archive.length), refused);
  graph.files.set(name, archive);
  await assert.rejects(restore(() => (existsSync(join(dataDir, "restore", remoteName)) ? 100 : 1e9)), refused);
  assert.deepEqual([existsSync(join(dataDir, "restore")), existsSync(join(dataDir, "restore-pending.json"))], [false, false]);
  assert.equal((await restore(() => 1e9)).backupId, backupId);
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

test("a number that was given out never comes back after a restore", async () => {
  const add = (name: string, db = t.p.ctx.db as unknown as DatabaseSync) => Number(db.prepare("INSERT INTO users (username, password_hash) VALUES (?, '!')").run(name).lastInsertRowid);
  t.p.ctx.db.exec("CREATE TABLE things (id INTEGER PRIMARY KEY AUTOINCREMENT)");
  const id = addTarget();
  const full = await t.p.backup.run(id, "full");
  const late = add("late"); // after the backup
  t.p.ctx.db.exec("INSERT INTO things DEFAULT VALUES"); // the first one
  await t.p.backup.prepareRestore(id, full.id);
  await t.p.server.close();
  applyPendingRestore(t.p.ctx.config.dataDir, t.p.ctx.config.confDir, () => undefined);
  const db = new DatabaseSync(join(t.p.ctx.config.dataDir, "app.db"));
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM users WHERE username = 'late'").get()!.n, 0);
  const next = add("next", db);
  assert.ok(next > late, `${next} is not over ${late}`);
  assert.equal(db.prepare("INSERT INTO things DEFAULT VALUES").run().lastInsertRowid, 2);
  db.close();
});

test("after a restore nobody reads the mailbox, until somebody turns that on again", async () => {
  const id = addTarget();
  /** What is in the settings after a restore, when this is in the backup. */
  const restored = async (mailIn: object | null) => {
    if (mailIn) t.p.ctx.settings.set("mailIn", mailIn);
    await t.p.backup.prepareRestore(id, (await t.p.backup.run(id, "full")).id);
    await t.p.server.close();
    t = await startTestPlatform({ root: t.root, backupSources: () => ({ media }) });
    return t.p.ctx.settings.get<{ restoredAt: string } | null>("mailIn", null);
  };
  // As 0.2.0 made it.
  t.p.ctx.db.exec("ALTER TABLE users DROP COLUMN mail_bounced; DELETE FROM migrations WHERE scope = 'platform' AND idx = 2");
  assert.equal(await restored(null), null);
  const [me] = (await (await signedIn(t.p))("GET", "/api/users")).body.users;
  assert.deepEqual([me.username, me.mailRefused], [ADMIN.username, false]);

  const reading = { on: true, mailbox: "support@example.com", startAt: "2026-12-26T08:00:00Z", categoryId: 7, own: ["help@example.com"] };
  const from = new Date().toISOString();
  const off = (await restored(reading))!;
  assert.deepEqual(off, { ...reading, on: false, restoredAt: off.restoredAt });
  assert.ok(from <= off.restoredAt && off.restoredAt <= new Date().toISOString(), off.restoredAt);
  assert.deepEqual(await restored(off), off, "nobody turned it on in between");
  assert.deepEqual(await restored({ ...reading, on: false }), { ...reading, on: false }, "somebody had turned it off");
});

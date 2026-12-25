/** SMB and OneDrive backup targets: pure helpers, the OneDrive upload session, the database schema. */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { Db, migrate, MIGRATIONS } from "../src/db.ts";
import { _clearOneDriveTokenCache, chunkRanges, CHUNK, folderPath, friendlyAuthError, nextOffset, OneDriveTarget, pollDeviceCode, startDeviceCode } from "../src/backup/targets/onedrive.ts";
import { PROTOCOLS } from "../src/backup/targets/index.ts";
import { parseSmbLs, smbArgs, smbDirParts, smbFailure, smbQuote, SmbTarget } from "../src/backup/targets/smb.ts";
import { onedriveConfigSchema, smbConfigSchema } from "../src/backup/targets/types.ts";
import { startGraphMock, type GraphMock } from "./graph-mock.ts";

const dir = mkdtempSync(join(tmpdir(), "rond-targets-"));
let graph: GraphMock;
before(async () => {
  graph = await startGraphMock();
  process.env.ROND_SSO_AUTHORITY = `${graph.base}/login`;
  process.env.ROND_GRAPH_URL = `${graph.base}/graph/v1.0`;
});
after(async () => {
  await graph.close();
  rmSync(dir, { recursive: true, force: true });
});

test("smb: config, arguments and quoting", () => {
  const cfg = smbConfigSchema.parse({ host: "nas.example.com", share: "\\\\backup\\", username: "rond", password: "x", encrypt: true, port: 4455 });
  assert.equal(cfg.share, "backup");
  assert.equal(cfg.protocol, "SMB3");
  assert.equal(cfg.directory, "rond-backups");
  assert.deepEqual(smbArgs(cfg, "/tmp/a", "rond-backups"), ["//nas.example.com/backup", "-A", "/tmp/a", "-m", "SMB3", "-p", "4455", "--client-protection=encrypt", "-D", "rond-backups"]);
  assert.ok(smbArgs({ ...cfg, username: "" }, "/tmp/a").includes("-N"));
  assert.deepEqual(smbDirParts("/a//b\\c/"), ["a", "b", "c"]);
  assert.throws(() => smbDirParts("a/../b"));
  assert.equal(smbQuote("x/y.tar.gz"), '"x\\y.tar.gz"');
  assert.equal(smbQuote("/tmp/x/y", true), '"/tmp/x/y"');
  assert.throws(() => smbQuote('bad"name'));
  assert.throws(() => smbQuote("a; rm"));
});

test("smb: ls output and NT_STATUS errors", () => {
  const out = `  .                                   D        0  Fri Nov  6 17:50:28 2026
  ..                                  D        0  Fri Nov  6 17:50:28 2026
  sub                                 D        0  Fri Nov  6 17:50:28 2026
  app_host_full_1.tar.gz              A   123456  Fri Nov  6 17:55:53 2026
  app host incr.tar.gz.json           N      812  Fri Nov  6 17:55:54 2026

		264212084 blocks of size 1024. 30959100 blocks available`;
  assert.deepEqual(parseSmbLs(out), [
    { name: "app_host_full_1.tar.gz", size: 123456 },
    { name: "app host incr.tar.gz.json", size: 812 },
  ]);
  assert.equal(smbFailure("NT_STATUS_OBJECT_NAME_COLLISION making remote directory \\a", ["NT_STATUS_OBJECT_NAME_COLLISION"]), null);
  assert.match(smbFailure("putting file x\nNT_STATUS_ACCESS_DENIED opening remote file \\x")!, /ACCESS_DENIED/);
});

test("smb: a wrong password gives a clear error", { skip: !process.env.ROND_IT_SMB_HOST }, async () => {
  const t = new SmbTarget(
    smbConfigSchema.parse({
      host: process.env.ROND_IT_SMB_HOST,
      port: process.env.ROND_IT_SMB_PORT ? Number(process.env.ROND_IT_SMB_PORT) : undefined,
      share: process.env.ROND_IT_SMB_SHARE,
      username: process.env.ROND_IT_SMB_USER,
      password: "wrong",
    }),
  );
  await assert.rejects(t.test(), /wrong user name or password/);
});

test("smb: encrypted connection round trip", { skip: !process.env.ROND_IT_SMB_HOST }, async () => {
  const t = new SmbTarget(
    smbConfigSchema.parse({
      host: process.env.ROND_IT_SMB_HOST,
      port: process.env.ROND_IT_SMB_PORT ? Number(process.env.ROND_IT_SMB_PORT) : undefined,
      share: process.env.ROND_IT_SMB_SHARE,
      username: process.env.ROND_IT_SMB_USER,
      password: process.env.ROND_IT_SMB_PASS,
      encrypt: true,
      directory: `it-smb-enc/${Date.now()}/deep`,
    }),
  );
  assert.match((await t.test()).details, /encrypted/);
  const src = join(dir, "enc.bin");
  writeFileSync(src, randomBytes(200_000));
  await t.upload(src, "enc.bin");
  assert.deepEqual(await t.list(), [{ name: "enc.bin", size: 200_000 }]);
  await t.download("enc.bin", join(dir, "enc.out"));
  assert.ok(readFileSync(join(dir, "enc.out")).equals(readFileSync(src)));
  await t.remove("enc.bin");
  await t.remove("enc.bin"); // already gone: no error
  assert.deepEqual(await t.list(), []);
});

test("smb: a full share keeps no half archive, and never under the name of a whole one", async () => {
  const [bin, log] = [mkdtempSync(join(dir, "bin-")), join(dir, "smbclient.log")];
  // Stands in for smbclient. The real one goes on with the next command when a file did not fit.
  writeFileSync(join(bin, "smbclient"), `#!/bin/sh\nfor last; do :; done\necho "$last" >> ${log}\ncase "$last" in put*) echo NT_STATUS_DISK_FULL; exit 1;; esac\n`, { mode: 0o755 });
  const { PATH } = process.env;
  process.env.PATH = `${bin}:${PATH}`;
  try {
    const t = new SmbTarget(smbConfigSchema.parse({ host: "nas.example.com", share: "backup", directory: "" }));
    await assert.rejects(t.upload("/tmp/a.tar.gz", "a.tar.gz"), /share is full/);
    assert.deepEqual(readFileSync(log, "utf8").split("\n"), ['put "/tmp/a.tar.gz" "a.tar.gz.part"', 'del "a.tar.gz.part"', ""]);
  } finally {
    process.env.PATH = PATH;
  }
});

test("onedrive: paths, chunks and error hints", () => {
  assert.equal(folderPath("/Back-ups/TV station/"), "Back-ups/TV%20station");
  assert.throws(() => folderPath("a/../b"));
  assert.equal(CHUNK % (320 * 1024), 0);
  assert.deepEqual(chunkRanges(10, 4), [
    { start: 0, end: 3 },
    { start: 4, end: 7 },
    { start: 8, end: 9 },
  ]);
  assert.deepEqual(chunkRanges(0), []);
  assert.match(friendlyAuthError("invalid_client", "AADSTS7000218: The request body must contain client_secret"), /Allow public client flows/);
  assert.match(friendlyAuthError("invalid_grant", "AADSTS70008: expired"), /connect OneDrive again/);
  assert.equal(nextOffset(["26214400-"]), 26214400);
  assert.equal(nextOffset(["4096-8191", "0-1023"]), 0);
  assert.equal(nextOffset([]), undefined);
});

test("onedrive: large file goes through an upload session, tokens rotate and are saved", async () => {
  const start = await startDeviceCode("contoso", "app-1");
  assert.equal((await pollDeviceCode("contoso", "app-1", start.device_code)).status, "pending");
  const done = await pollDeviceCode("contoso", "app-1", start.device_code);
  assert.equal(done.status, "done");
  const saved: Record<string, unknown>[] = [];
  const cfg = onedriveConfigSchema.parse({ clientId: "app-1", tenant: "contoso", folder: "Big", account: "big@x", refreshToken: done.status === "done" ? done.refreshToken : "" });
  const t = new OneDriveTarget(cfg, { saveConfig: (p) => saved.push(p) });
  const src = join(dir, "big.bin");
  const size = CHUNK * 2 + 12345;
  writeFileSync(src, randomBytes(size));
  const before = graph.sessionChunks;
  await t.upload(src, "big.bin");
  assert.equal(graph.sessionChunks - before, 3);
  assert.equal(graph.files.get("Big/big.bin")!.length, size);
  assert.deepEqual(await t.list(), [{ name: "big.bin", size }]);
  await t.download("big.bin", join(dir, "big.out"));
  assert.ok(readFileSync(join(dir, "big.out")).equals(readFileSync(src)));
  // The refresh token was rotated once and handed to the store.
  assert.equal(saved.length, 1);
  assert.ok(graph.validRefresh.has(String(saved[0]!.refreshToken)));
  await t.remove("big.bin");
  assert.equal(graph.files.has("Big/big.bin"), false);
});

async function connected(folder: string, saved: Record<string, unknown>[] = []) {
  const start = await startDeviceCode("contoso", "app-1");
  let done = await pollDeviceCode("contoso", "app-1", start.device_code);
  if (done.status === "pending") done = await pollDeviceCode("contoso", "app-1", start.device_code);
  assert.equal(done.status, "done");
  const cfg = onedriveConfigSchema.parse({ clientId: "app-1", tenant: "contoso", folder, account: `${folder}@x`, refreshToken: done.status === "done" ? done.refreshToken : "" });
  return new OneDriveTarget(cfg, { saveConfig: (p) => saved.push(p) });
}

test("onedrive: an upload session resumes after a dropped connection or a busy server", async () => {
  process.env.ROND_GRAPH_BACKOFF_MS = "1";
  const t = await connected("Resume");
  const src = join(dir, "resume.bin");
  const size = CHUNK * 3 + 777;
  writeFileSync(src, randomBytes(size));
  graph.dropChunks = 1;
  graph.busyChunks = 1;
  await t.upload(src, "resume.bin");
  assert.equal(graph.dropChunks, 0);
  assert.equal(graph.busyChunks, 0);
  assert.ok(graph.files.get("Resume/resume.bin")!.equals(readFileSync(src)));
  // A download that is cut short is tried again and checked against the size in OneDrive.
  graph.truncateDownloads = 1;
  await t.download("resume.bin", join(dir, "resume.out"));
  assert.equal(graph.truncateDownloads, 0);
  assert.ok(readFileSync(join(dir, "resume.out")).equals(readFileSync(src)));
  await assert.rejects(t.download("missing.bin", join(dir, "missing.out")), /HTTP 404/);
});

test("onedrive: parallel calls share one token refresh (rotation-safe)", async () => {
  const saved: Record<string, unknown>[] = [];
  const t = await connected("Para", saved);
  _clearOneDriveTokenCache();
  const before = graph.refreshes;
  await Promise.all([t.list(), t.list(), t.list()]);
  assert.equal(graph.refreshes - before, 1);
  assert.equal(saved.length, 1);
});

test("onedrive: not connected and revoked sign-ins", async () => {
  await assert.rejects(new OneDriveTarget(onedriveConfigSchema.parse({ clientId: "a" })).list(), /not connected/);
  await assert.rejects(new OneDriveTarget(onedriveConfigSchema.parse({ clientId: "a", account: "z", refreshToken: "revoked" })).list(), /connect OneDrive again/);
});

test("onedrive: connecting again helps at once, not only after a restart", async ({ mock }) => {
  mock.timers.enable({ apis: ["Date"], now: Date.now() });
  for (const noticed of [true, false]) {
    const old = await connected("Again");
    await old.list(); // from now on the token of this sign-in is in memory
    graph.validRefresh.clear(); // somebody gave this account a new password
    mock.timers.tick(2 * 3600_000);
    if (noticed) await assert.rejects(old.list(), /connect OneDrive again/);
    assert.deepEqual(await (await connected("Again")).list(), []);
  }
});

test("schema: every protocol is accepted, runs outlive their target, migrating again changes nothing", () => {
  const db = new Db(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  migrate(db);
  migrate(db);
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM migrations").get() as { n: number }).n, MIGRATIONS.length);
  for (const protocol of PROTOCOLS) db.prepare("INSERT INTO backup_targets (name, protocol, config) VALUES ('x', ?, '{}')").run(protocol);
  db.prepare("INSERT INTO backup_runs (id, target_id, kind, status, started_at) VALUES ('r1', 1, 'full', 'success', 'now')").run();
  db.prepare("DELETE FROM backup_targets WHERE id = 1").run();
  assert.equal((db.prepare("SELECT target_id FROM backup_runs WHERE id = 'r1'").get() as { target_id: number | null }).target_id, null);
});

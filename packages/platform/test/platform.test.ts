/**
 * End-to-end test of the platform API: login, mail settings masking, and
 * full + incremental backup and restore against real FTP, FTPS and SCP servers.
 * The backup part needs ROND_IT_FTP_* / ROND_IT_SCP_* / ROND_IT_SMB_* env vars (see packages/platform/test/README.md);
 * OneDrive always runs, against an in-process Microsoft Graph mock.
 */
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { applyPendingRestore, createPlatform, type Platform } from "../src/index.ts";
import { _clearOneDriveTokenCache } from "../src/backup/targets/onedrive.ts";
import { startGraphMock, type GraphMock } from "./graph-mock.ts";

const root = mkdtempSync(join(tmpdir(), "rond-test-"));
process.env.ROND_DATA_DIR = join(root, "data");
process.env.ROND_CONF_DIR = join(root, "conf");
const media = join(root, "media");
process.env.ROND_DEFAULT_ADMIN = "admin:correct horse battery";
mkdirSync(media, { recursive: true });

let p: Platform;
let cookie = "";
const api = async (method: string, url: string, payload?: unknown) => {
  const res = await p.server.inject({ method: method as "GET", url, payload: payload as object, headers: cookie ? { cookie } : {} });
  const set = res.headers["set-cookie"];
  if (set) cookie = String(Array.isArray(set) ? set[0] : set).split(";")[0]!;
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
};

test.before(async () => {
  p = await createPlatform({ app: { id: "testapp", name: "Test App", defaultPort: 0 }, backupSources: () => ({ media }) });
});
test.after(async () => {
  await p.server.close();
  rmSync(root, { recursive: true, force: true });
});

test("auth: protected routes, login", async () => {
  assert.equal((await api("GET", "/api/system/info")).status, 401);
  assert.equal((await api("GET", "/api/auth/status")).body.setupRequired, false);
  assert.equal((await api("POST", "/api/auth/login", { username: "admin", password: "correct horse battery" })).status, 200);
  const info = await api("GET", "/api/system/info");
  assert.equal(info.status, 200);
  assert.equal(info.body.app.id, "testapp");
  await api("POST", "/api/auth/logout");
  cookie = "";
  assert.equal((await api("POST", "/api/auth/login", { username: "admin", password: "wrong password!!" })).status, 401);
  assert.equal((await api("POST", "/api/auth/login", { username: "ADMIN", password: "correct horse battery" })).status, 200);
});

test("mail: secrets are encrypted at rest and masked in the API", async () => {
  const saved = await api("PUT", "/api/settings/mail", {
    enabled: true,
    host: "smtp.example.com",
    port: 587,
    security: "starttls",
    auth: { method: "password", username: "u@example.com", password: "s3cret-pass" },
    fromAddress: "rond@example.com",
  });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.auth.password, "********");
  const raw = p.ctx.db.prepare("SELECT value FROM settings WHERE key = 'mail'").get() as { value: string };
  assert.ok(!raw.value.includes("s3cret-pass"));
  // Saving the mask again keeps the stored secret.
  await api("PUT", "/api/settings/mail", { ...saved.body, fromName: "Support" });
  assert.equal(p.mail.getConfig().auth.password, "s3cret-pass");
});

test("mail: a stored secret only goes to the server that it was saved for", async () => {
  const save = async (config: object) => (await api("PUT", "/api/settings/mail", config)).body;
  const refused = async (config: object) => {
    const before = p.mail.getConfig();
    for (const [method, url, body] of [["PUT", "", config], ["POST", "/verify", { config }], ["POST", "/test", { config, to: "boss@example.com" }]] as const) {
      const res = await api(method, `/api/settings/mail${url}`, body);
      assert.deepEqual([res.status, res.body.error], [400, "secret_needed"], `${url} ${JSON.stringify(config)}`);
    }
    assert.deepEqual(p.mail.getConfig(), before);
  };
  const secrets = { password: "s3cret-pass", oauth2ClientSecret: "client-secret", oauth2RefreshToken: "refresh" };
  const config = { host: "smtp.example.com", auth: { username: "u@example.com", oauth2TokenUrl: "https://login.example.com/token", ...secrets }, dkim: { privateKey: "dkim-key" } };
  const saved = await save(config);
  for (const change of [{ host: "smtp.example.net" }, { port: 25 }, { security: "none" }]) {
    for (const method of ["password", "oauth2"]) await refused({ ...saved, auth: { ...saved.auth, method }, ...change });
    assert.equal((await api("PATCH", "/api/settings/mail", change)).body.error, "secret_needed", "also when the page sends nothing else");
  }
  // Each of the two is enough to be refused.
  for (const known of ["oauth2ClientSecret", "oauth2RefreshToken"]) {
    await refused({ ...saved, auth: { ...saved.auth, method: "oauth2", oauth2TokenUrl: "https://login.example.net/token", [known]: "a new one" } });
  }

  // What is not in use stays behind, or somebody could use it after the move. The key for DKIM never leaves.
  for (const unused of [{ auth: { ...saved.auth, method: "none" } }, { via: "microsoft", mailbox: "support@example.com" }]) {
    await save(config);
    await save({ ...saved, host: "smtp.example.net", ...unused });
    const { auth, dkim } = p.mail.getConfig();
    assert.deepEqual([auth.password, auth.oauth2ClientSecret, auth.oauth2RefreshToken, dkim.privateKey], ["", "", "", "dkim-key"]);
  }
});

test("settings: what is not sent stays as it is, so two people can save at the same moment", async () => {
  for (const [url, one, other] of [
    ["/api/settings/mail", { fromName: "Rond" }, { replyTo: "info@example.com" }],
    ["/api/settings/sso", { buttonLabel: "Office 365" }, { allowedDomains: ["example.com"] }],
    ["/api/backup/schedule", { retentionFull: 9 }, { notifyOnSuccess: true }],
    ["/api/system/update/settings", { channel: "test" }, { autoCheck: false }],
  ] as const) {
    const before = (await api("PATCH", url, {})).body;
    await Promise.all([api("PATCH", url, one), api("PATCH", url, other)]);
    assert.deepEqual((await api("PATCH", url, {})).body, { ...before, ...one, ...other }, url);
  }
});

test("mail: checking a server that is not there gives its error", async () => {
  const res = await api("POST", "/api/settings/mail/verify", { config: { host: "127.0.0.1", port: 1, security: "none", auth: { method: "none" } } });
  assert.equal(res.body.ok, false);
  assert.match(res.body.error, /ECONNREFUSED/);
});

test("mail: a server that says far too much is cut off", async () => {
  const server = createServer((socket) => void socket.on("error", () => undefined).end(`220 ${"x".repeat(20_000)}`)).listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  const res = await api("POST", "/api/settings/mail/verify", { config: { host: "127.0.0.1", port, security: "none", auth: { method: "none" } } });
  server.close();
  assert.deepEqual(res.body, { ok: false, error: "Server response exceeds maximum allowed size" });
});

test("mail: a wrong field is said the same way by both buttons as when saving", async () => {
  const config = { host: "127.0.0.1", alertRecipients: ["no address"] };
  for (const [method, url, body] of [["PUT", "", config], ["POST", "/verify", { config }], ["POST", "/test", { config, to: "boss@example.com" }]] as const) {
    const res = await api(method, `/api/settings/mail${url}`, body);
    assert.deepEqual([res.status, res.body.error, res.body.issues?.[0].path], [400, "validation_failed", ["alertRecipients", 0]], url);
  }
});

const targets: { name: string; protocol: "ftp" | "ftps" | "scp" | "smb" | "onedrive"; config: Record<string, unknown> }[] = [];
let graph: GraphMock | undefined;
targets.push({ name: "onedrive", protocol: "onedrive", config: { tenant: "contoso", clientId: "app-1", folder: "Back-ups/Rond" } });
if (process.env.ROND_IT_SMB_HOST) {
  targets.push({
    name: "smb",
    protocol: "smb",
    config: {
      host: process.env.ROND_IT_SMB_HOST,
      port: process.env.ROND_IT_SMB_PORT ? Number(process.env.ROND_IT_SMB_PORT) : undefined,
      share: process.env.ROND_IT_SMB_SHARE,
      username: process.env.ROND_IT_SMB_USER,
      password: process.env.ROND_IT_SMB_PASS,
      encrypt: process.env.ROND_IT_SMB_ENCRYPT === "1",
      directory: "it-smb/backups",
    },
  });
}
if (process.env.ROND_IT_FTP_HOST) {
  const base = {
    host: process.env.ROND_IT_FTP_HOST,
    port: Number(process.env.ROND_IT_FTP_PORT ?? 21),
    username: process.env.ROND_IT_FTP_USER,
    password: process.env.ROND_IT_FTP_PASS,
    verifyCertificate: false,
  };
  targets.push({ name: "ftp", protocol: "ftp", config: { ...base, directory: "it-ftp" } });
  targets.push({ name: "ftps", protocol: "ftps", config: { ...base, directory: "it-ftps", tlsMode: "explicit" } });
}
if (process.env.ROND_IT_SCP_HOST) {
  targets.push({
    name: "scp",
    protocol: "scp",
    config: {
      host: process.env.ROND_IT_SCP_HOST,
      port: Number(process.env.ROND_IT_SCP_PORT ?? 22),
      username: process.env.ROND_IT_SCP_USER,
      authMethod: "key",
      privateKey: readFileSync(process.env.ROND_IT_SCP_KEY!, "utf8"),
      directory: "it-scp/backups",
    },
  });
}

for (const t of targets) {
  test(`backup: full + incremental + restore over ${t.name}`, async () => {
    // Fresh instance per target: restore swaps the database file on disk.
    await p.server.close();
    const tRoot = mkdtempSync(join(tmpdir(), `rond-${t.name}-`));
    process.env.ROND_DATA_DIR = join(tRoot, "data");
    process.env.ROND_CONF_DIR = join(tRoot, "conf");
    rmSync(media, { recursive: true, force: true });
    mkdirSync(media, { recursive: true });
    p = await createPlatform({ app: { id: "testapp", name: "Test App", defaultPort: 0 }, backupSources: () => ({ media }) });
    cookie = "";
    await api("POST", "/api/auth/login", { username: "admin", password: "correct horse battery" });
    // The first administrator's password file never goes into a backup.
    writeFileSync(join(tRoot, "conf", "initial-password"), "not for the archive");
    // Unique remote directory per run.
    if (t.config.directory) t.config.directory = `${t.config.directory}-${Date.now()}`;
    writeFileSync(join(media, "keep.txt"), "unchanged");
    writeFileSync(join(media, "change.txt"), "version 1");
    writeFileSync(join(media, "delete.txt"), "will be deleted");
    p.ctx.settings.set("marker", "before-full");

    if (t.protocol === "onedrive") {
      graph ??= await startGraphMock();
      process.env.ROND_SSO_AUTHORITY = `${graph.base}/login`;
      process.env.ROND_GRAPH_URL = `${graph.base}/graph/v1.0`;
      const start = await api("POST", "/api/backup/onedrive/start", { tenant: "contoso", clientId: "app-1" });
      assert.equal(start.body.ok, true, start.body.error);
      assert.equal(start.body.userCode, "ABCD-1234");
      assert.equal((await api("POST", "/api/backup/onedrive/poll", { flowId: start.body.flowId })).body.status, "pending");
      const done = await api("POST", "/api/backup/onedrive/poll", { flowId: start.body.flowId });
      assert.equal(done.body.status, "done");
      assert.equal(done.body.account, "backup@example.com");
      // The browser only ever sees a reference to the sign-in, never the token.
      assert.match(done.body.refreshToken, /^flow:/);
      t.config.refreshToken = done.body.refreshToken;
      t.config.account = done.body.account;
    }
    const tested = await api("POST", "/api/backup/targets/test", { name: t.name, protocol: t.protocol, config: t.config });
    assert.equal(tested.body.ok, true, tested.body.error);
    const config = t.protocol === "scp" ? { ...t.config, hostKeySha256: tested.body.hostKeySha256 } : t.config;
    const created = await api("POST", "/api/backup/targets", { name: t.name, protocol: t.protocol, enabled: true, config });
    assert.equal(created.status, 200, JSON.stringify(created.body));
    assert.equal(created.body.config.privateKey ?? created.body.config.password ?? created.body.config.refreshToken, "********");
    const targetId = created.body.id as number;

    // Forget cached access tokens: the backup must work with the stored (rotated) refresh token alone.
    _clearOneDriveTokenCache();
    const full = await p.backup.run(targetId, "full");
    assert.equal(full.kind, "full");
    const fullManifest = (p.ctx.db.prepare("SELECT manifest FROM backup_runs WHERE id = ?").get(full.id) as { manifest: string }).manifest;
    assert.ok(fullManifest.includes("conf/secret.key"));
    assert.ok(!fullManifest.includes("initial-password"));

    writeFileSync(join(media, "change.txt"), "version 2");
    writeFileSync(join(media, "new.txt"), "brand new");
    rmSync(join(media, "delete.txt"));
    p.ctx.settings.set("marker", "after-incremental");
    const incr = await p.backup.run(targetId, "incremental");
    assert.equal(incr.kind, "incremental");
    const runs = p.backup.listRuns() as { id: string; fileCount: number }[];
    const incrRun = runs.find((r) => r.id === incr.id)!;
    // db + change.txt + new.txt (keep.txt and conf are unchanged).
    assert.equal(incrRun.fileCount, 3);

    const remote = await p.backup.listRemote(targetId);
    assert.deepEqual(remote.map((r) => r.kind), ["incremental", "full"]);

    // Wreck local state, then restore the incremental.
    writeFileSync(join(media, "change.txt"), "corrupted");
    writeFileSync(join(media, "junk.txt"), "junk");
    await p.backup.prepareRestore(targetId, incr.id);
    assert.ok(applyPendingRestore(p.ctx.config.dataDir, p.ctx.config.confDir, () => undefined));
    assert.equal(readFileSync(join(media, "keep.txt"), "utf8"), "unchanged");
    assert.equal(readFileSync(join(media, "change.txt"), "utf8"), "version 2");
    assert.equal(readFileSync(join(media, "new.txt"), "utf8"), "brand new");
    assert.equal(existsSync(join(media, "delete.txt")), false);
    assert.equal(existsSync(join(media, "junk.txt")), false);
    // Database file on disk was replaced with the snapshot from the incremental backup.
    const { DatabaseSync } = await import("node:sqlite");
    const restored = new DatabaseSync(join(p.ctx.config.dataDir, "app.db"));
    assert.equal((restored.prepare("SELECT value FROM settings WHERE key = 'marker'").get() as { value: string }).value, '"after-incremental"');
    restored.close();
    if (graph && t.protocol === "onedrive") {
      // Rotated refresh tokens were written back, so the stored one is still accepted.
      assert.ok(graph.refreshes >= 1);
      assert.ok(graph.validRefresh.has(String(p.backup.getTarget(targetId).config.refreshToken)));
      assert.ok([...graph.files.keys()].every((f) => f.startsWith("Back-ups/Rond/")));
    }
  });
}
test.after(async () => {
  await graph?.close();
});

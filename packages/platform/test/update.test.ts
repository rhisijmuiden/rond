import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { UpdateService, parseTrustProxy, type ReleaseInfo, type ReleaseSource } from "../src/index.ts";
import { signedIn, startTestPlatform } from "./helpers.ts";

const deb = { x64: "amd64", arm64: "arm64" }[process.arch as string] ?? process.arch;
const rel = (version: string, prerelease: boolean): ReleaseInfo => ({
  tag: `v${version}`, name: version, body: "", draft: false, prerelease, publishedAt: "2026-12-01T00:00:00Z", url: "",
  assets: [{ name: `testapp_${version.replace(/-/g, ".")}_${deb}.deb`, size: 1 }],
});

test("the repository only comes from the environment", async () => {
  const t = await startTestPlatform({ env: { ROND_UPDATE_REPOSITORY: "example/fork" } });
  try {
    const admin = await signedIn(t.p);
    const saved = await admin("PUT", "/api/system/update/settings", { channel: "test", autoCheck: false, repository: "evil/repo", githubToken: "x" });
    assert.deepEqual(saved.body, { channel: "test", autoCheck: false, repository: "example/fork" });
    assert.deepEqual((await admin("GET", "/api/system/update")).body.settings, saved.body);
    assert.equal((await admin("POST", "/api/system/update/apply", {})).body.error, "development_build");
  } finally {
    await t.stop();
  }
});

test("a repository that is not owner/name stops the start", async () => {
  for (const bad of ["rond", "a/b/c", "../x", "a/..", "https://github.com/a/b", "a/b?x=1"])
    await assert.rejects(startTestPlatform({ env: { ROND_UPDATE_REPOSITORY: bad } }), /owner\/name/, bad);
});

test("channels: test builds follow the test channel until someone chooses", async () => {
  const t = await startTestPlatform({ env: { ROND_VERSION: "0.1.0-test.1" } });
  try {
    const source: ReleaseSource = { list: async () => [rel("0.1.0-test.2", true), rel("0.0.9", false)], download: async () => new Response("") };
    const updates = new UpdateService(t.p.ctx, source);
    assert.equal((await updates.check()).latest, "0.1.0-test.2");
    updates.saveSettings({ channel: "production", autoCheck: true });
    const check = await updates.check();
    assert.deepEqual([check.latest, check.available, check.isDowngrade], ["0.0.9", true, true]);
  } finally {
    await t.stop();
  }
});

/** An installed 0.1.0 that finds 0.2.0; `sums` and the installer command decide how it goes. */
async function installed(sums: (file: string, sha: string) => string, command: string, limitMs?: number) {
  const t = await startTestPlatform({ env: { ROND_PACKAGED: "1", ROND_VERSION: "0.1.0" } });
  const content = Buffer.alloc(300_000, "package");
  const release = rel("0.2.0", false);
  const name = release.assets[0]!.name;
  release.assets.push({ name: "SHA256SUMS", size: 1 });
  const source: ReleaseSource = {
    list: async () => [release],
    download: async (_tag, asset) => new Response(asset === "SHA256SUMS" ? sums(name, createHash("sha256").update(content).digest("hex")) : content),
  };
  // The file comes after the command, so in "$0".
  const updates = new UpdateService(t.p.ctx, source, ["sh", "-c", command], limitMs);
  const until = async (status: string) => {
    for (let i = 0; i < 200 && updates.status().state?.status !== status; i++) await new Promise((r) => setTimeout(r, 10));
    const { applying, state } = updates.status();
    return { applying, state: state! };
  };
  return { t, updates, until, file: join(t.p.ctx.config.dataDir, "updates", name), content };
}

test("installing: the checked package goes to the installer", async () => {
  const { t, updates, until, file, content } = await installed((name, sha) => `${sha}  ${name}\n`, 'cp "$0" "$0.seen"');
  try {
    assert.deepEqual(await updates.apply(), { started: true, from: "0.1.0", to: "0.2.0" });
    const { applying, state } = await until("installing");
    assert.deepEqual([applying, state.status, state.to], [true, "installing", "0.2.0"]);
    await assert.rejects(updates.apply(), { code: "update_in_progress" });
    for (let i = 0; i < 200 && !existsSync(`${file}.seen`); i++) await new Promise((r) => setTimeout(r, 10));
    assert.ok(readFileSync(`${file}.seen`).equals(content));
  } finally {
    await t.stop();
  }
});

test("installing: the next start tells whether the new version is there", async () => {
  for (const [version, status] of [["0.2.0", "installed"], ["0.1.0", "failed"]] as const) {
    const { t, updates } = await installed((name, sha) => `${sha}  ${name}\n`, "exit 0");
    await updates.apply();
    await t.p.server.close();
    const again = await startTestPlatform({ root: t.root, env: { ROND_VERSION: version } });
    const { state, applying } = again.p.updates.status();
    assert.deepEqual([state?.status, state?.to, state?.error, applying], [status, "0.2.0", status === "failed" ? "update_unfinished" : undefined, false]);
    assert.equal(existsSync(join(t.root, "data", "updates")), false, "the package is cleared up");
    await again.stop();
  }
});

test("installing: a wrong or missing checksum stops it", async () => {
  for (const sums of [(name: string) => `${"0".repeat(64)}  ${name}\n`, () => `${"0".repeat(64)}  other.deb\n`]) {
    const { t, updates, file } = await installed(sums, 'touch "$0.seen"');
    try {
      await assert.rejects(updates.apply(), { statusCode: 502, code: "update_damaged" });
      const { applying, state } = updates.status();
      assert.deepEqual([applying, state?.status, state?.error, existsSync(`${file}.seen`)], [false, "failed", "update_damaged", false]);
    } finally {
      await t.stop();
    }
  }
});

test("installing: a refusal, or no restart in time, shows up as failed and allows another try", async () => {
  const good = (name: string, sha: string) => `${sha}  ${name}\n`;
  for (const [command, limit, text] of [["echo 'refusing to install: no such file' >&2; exit 2", undefined, /refusing to install/], ["exit 0", 30, /^update_unfinished$/]] as const) {
    const { t, updates, until } = await installed(good, command, limit);
    try {
      await updates.apply();
      const { applying, state } = await until("failed");
      assert.deepEqual([applying, state.status], [false, "failed"]);
      assert.match(state.error!, text);
      assert.ok((await updates.apply()).started);
      await until("failed");
    } finally {
      await t.stop();
    }
  }
});

test("installing: a version that somebody installed by hand ends the failure", async () => {
  const { t, updates, until } = await installed((name, sha) => `${sha}  ${name}\n`, "exit 2");
  await updates.apply();
  await until("failed");
  await t.p.server.close();
  for (const [version, status] of [["0.1.0", "failed"], ["0.2.1", "installed"]] as const) {
    const again = await startTestPlatform({ root: t.root, env: { ROND_VERSION: version } });
    assert.equal(again.p.updates.status().state?.status, status, version);
    await (status === "installed" ? again.stop() : again.p.server.close());
  }
});

test("ROND_TRUST_PROXY", () => {
  assert.equal(parseTrustProxy(undefined), "loopback, linklocal, uniquelocal");
  assert.equal(parseTrustProxy(" "), "loopback, linklocal, uniquelocal");
  assert.equal(parseTrustProxy("10.0.0.2"), "10.0.0.2");
  assert.equal(parseTrustProxy("off"), false);
});

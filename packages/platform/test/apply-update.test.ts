/** The update helper that runs as root (packaging/debian/apply-update), in a folder of its own and with stand-ins for the network, systemd and dpkg-query. */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const skip = existsSync("/usr/bin/dpkg-deb") ? false : "needs dpkg";
const root = mkdtempSync(join(tmpdir(), "rond-helper-"));
const drop = join(root, "updates");
const helper = join(root, "apply-update");
const arch = skip ? "" : execFileSync("dpkg", ["--print-architecture"], { encoding: "utf8" }).trim();
const fileOf = (version: string) => join(drop, `rond_${version.replace("-", ".")}_${arch}.deb`);

function executable(name: string, body: string) {
  writeFileSync(join(root, "bin", name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
}
/** Builds a package; `published` puts its checksum in the release of that version. */
function pack(version: string, content: string, published = true) {
  const tree = join(root, "tree");
  mkdirSync(join(tree, "DEBIAN"), { recursive: true });
  writeFileSync(join(tree, "DEBIAN", "control"), `Package: rond\nVersion: ${version.replace("-", "~")}\nArchitecture: ${arch}\nMaintainer: Rond <noreply@example.com>\nDescription: ${content}\n`);
  execFileSync("dpkg-deb", ["--root-owner-group", "--build", tree, fileOf(version)], { stdio: "ignore" });
  if (published) writeFileSync(join(root, `sums-v${version}`), `${createHash("sha256").update(readFileSync(fileOf(version))).digest("hex")}  ${fileOf(version).slice(drop.length + 1)}\n`);
  return fileOf(version);
}
const installed = (version: string) => writeFileSync(join(root, "installed"), version.replace("-", "~"));
const latest = (tag: string) => writeFileSync(join(root, "latest"), tag);
const run = (file: string) => {
  rmSync(join(root, "apt"), { force: true });
  const r = spawnSync(helper, [file], { encoding: "utf8" });
  return { code: r.status, error: r.stderr.trim(), staged: existsSync(join(root, "apt")) ? readFileSync(join(root, "apt"), "utf8").trim() : null };
};
const content = (deb: string) => execFileSync("dpkg-deb", ["-f", deb, "Description"], { encoding: "utf8" }).trim();

test.before(() => {
  for (const d of [drop, join(root, "bin"), join(root, "cache")]) mkdirSync(d);
  const script = readFileSync(join(import.meta.dirname, "../../../packaging/debian/apply-update"), "utf8")
    .replace(/^PATH=.*$/m, `PATH=${join(root, "bin")}:/usr/sbin:/usr/bin:/sbin:/bin`)
    .replace("/var/lib/rond/updates", drop)
    .replace("/var/cache/rond-update", join(root, "cache", "rond-update"))
    .replace("/etc/rond/env", join(root, "env"));
  writeFileSync(helper, script, { mode: 0o755 });
  // Answers "releases/latest" with the address it ends at, and SHA256SUMS with the file of that tag.
  executable("curl", `out= url=\nwhile [ $# -gt 0 ]; do case "$1" in -o) out=$2; shift ;; https:*) url=$1 ;; esac; shift; done\ncase "$url" in */releases/latest) echo "https://github.com/example/rond/releases/tag/$(cat ${root}/latest)" ;; *) tag=\${url%/*}; stat -c %a "\${out%/*}" > ${root}/mode; cat "${root}/sums-\${tag##*/}" > "$out" ;; esac`);
  executable("systemd-run", `for file in "$@"; do :; done\necho "$file" > ${root}/apt`);
  executable("dpkg-query", `cat ${root}/installed`);
  latest("v0.2.0");
});
test.after(() => rmSync(root, { recursive: true, force: true }));
test.beforeEach(() => installed("0.1.0"));

test("installs the published package, also a test version", { skip }, () => {
  for (const version of ["0.2.0", "0.3.0-test.12"]) {
    const { code, error, staged } = run(pack(version, "real"));
    assert.deepEqual([code, error], [0, ""], version);
    assert.equal(content(staged!), "real");
    assert.equal(readFileSync(join(root, "mode"), "utf8").trim(), "700", "nobody else can read the copy before it is checked");
  }
});

test("a second run cannot swap the package that the first one checked", { skip }, () => {
  const { staged } = run(pack("0.2.0", "real"));
  const staging = join(root, "cache", "rond-update");
  const before = readdirSync(staging).length;
  const second = run(pack("0.2.0", "evil", false));
  assert.match(second.error, /checksum does not match/);
  assert.equal(second.staged, null);
  assert.equal(content(staged!), "real", "apt can still be waiting for its turn");
  assert.equal(readdirSync(staging).length, before, "a refused package is not kept");
});

test("an older version is refused, except the latest release for who leaves the test channel", { skip }, () => {
  installed("0.3.0-test.4");
  pack("0.1.0", "old");
  assert.match(run(fileOf("0.1.0")).error, /older than the installed version/);
  assert.match(run(pack("0.3.0-test.3", "old test")).error, /older than the installed version/);
  assert.equal(run(pack("0.2.0", "real")).code, 0);
});

test("other files, names and places are refused", { skip }, () => {
  const real = pack("0.2.0", "real");
  symlinkSync(real, fileOf("0.2.1"));
  writeFileSync(join(drop, `rond_0.2.0.dev_${arch}.deb`), "x");
  for (const bad of [fileOf("0.2.1"), join(drop, `rond_0.2.0.dev_${arch}.deb`), `${drop}/../updates/rond_0.2.0_${arch}.deb`, join(root, "rond_0.2.0.deb"), join(drop, "rond_9.9.9_other.deb")]) {
    const { code, error, staged } = run(bad);
    assert.deepEqual([code, staged], [2, null], bad);
    assert.match(error, /^refusing to install/);
  }
  assert.match(run(pack("0.9.0", "never released", false)).error, /no checksums for v0.9.0/);
});

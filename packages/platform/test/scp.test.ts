/** The SCP target against a small SSH server in this process (ssh2), so it also runs without a real one. */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { test } from "node:test";
import ssh2, { type ServerChannel } from "ssh2";
import { createTarget } from "../src/index.ts";

const dir = mkdtempSync(join(tmpdir(), "rond-scp-"));
const { private: hostKey } = ssh2.utils.generateKeyPairSync("ed25519");
const unquote = (s: string) => s.replace(/^'|'$/g, "");
/** What goes wrong with an upload. The server keeps what it had until then. */
let trouble: "disk full" | "connection lost" | "scp killed" | "connection lost at the rename" | null = null;
let connections = 0;

/** `scp -t <file>`: receives one file. */
function receive(ch: ServerChannel, path: string, hangUp: () => void) {
  let head = "";
  let size = -1;
  let got = 0;
  const parts: Buffer[] = [];
  ch.write(Buffer.from([0]));
  ch.on("data", (d: Buffer) => {
    if (size < 0) {
      head += d.toString("latin1");
      const m = /^C0640 (\d+) .*\n$/.exec(head);
      if (!m) return;
      size = Number(m[1]);
      return void ch.write(Buffer.from([0]));
    }
    parts.push(d);
    got += d.length;
    if (trouble === "connection lost" || trouble === "scp killed") {
      writeFileSync(path, d);
      return trouble === "scp killed" ? (ch.stderr.write("Killed"), ch.exit(1), ch.close()) : hangUp();
    }
    if (got < size + 1) return; // the file and a closing 0
    const full = trouble === "disk full"; // the real one also takes everything first
    writeFileSync(path, Buffer.concat(parts).subarray(0, full ? size / 2 : size));
    ch.write(full ? "\x01scp: No space left on device\n" : Buffer.from([0]));
    ch.exit(0);
    ch.end();
  });
}

/** `scp -f <file>`: sends one file, as fast as the other side takes it. */
function send(ch: ServerChannel, path: string) {
  ch.once("data", () => {
    ch.write(`C0640 ${statSync(path).size} ${basename(path)}\n`);
    ch.once("data", () => {
      ch.write(Buffer.concat([readFileSync(path), Buffer.from([0])]));
      ch.once("data", () => (ch.exit(0), ch.end()));
    });
  });
}

const server = new ssh2.Server({ hostKeys: [hostKey] }, (client) => {
  connections++;
  client.on("authentication", (ctx) => (ctx.method === "password" && ctx.password === "secret" ? ctx.accept() : ctx.reject(["password"])));
  client.on("error", () => undefined);
  client.on("session", (accept) =>
    accept().on("exec", (acceptExec, _reject, { command }) => {
      const ch = acceptExec();
      const scp = /^scp -(t|f) (.+)$/.exec(command);
      if (scp) return scp[1] === "t" ? receive(ch, unquote(scp[2]!), () => client.end()) : send(ch, unquote(scp[2]!));
      if (trouble === "connection lost at the rename" && command.startsWith("mv ")) return client.end();
      execFile("sh", ["-c", command], (err, stdout, stderr) => {
        ch.stderr.write(stderr);
        ch.write(stdout);
        ch.exit(err ? 1 : 0);
        ch.end();
      });
    }),
  );
});

test.before(() => new Promise<void>((r) => server.listen(0, "127.0.0.1", r)));
test.afterEach(() => void (trouble = null));
test.after(() => {
  server.close();
  rmSync(dir, { recursive: true, force: true });
});
const target = (over: Record<string, unknown> = {}) =>
  createTarget("scp", { host: "127.0.0.1", port: (server.address() as AddressInfo).port, username: "rond", authMethod: "password", password: "secret", directory: join(dir, "back ups"), ...over });

test("scp: upload, list, download and remove", async () => {
  const src = join(dir, "source.bin");
  writeFileSync(src, randomBytes(3 * 1024 * 1024 + 11));
  const t = target();
  const { hostKeySha256 } = await t.test();
  assert.match(hostKeySha256!, /^SHA256:/);
  await t.upload(src, "a.tar.gz");
  assert.deepEqual(await t.list(), [{ name: "a.tar.gz", size: 3 * 1024 * 1024 + 11 }]);
  await target({ hostKeySha256 }).download("a.tar.gz", join(dir, "copy.bin"));
  assert.ok(readFileSync(join(dir, "copy.bin")).equals(readFileSync(src)));
  await t.remove("a.tar.gz");
  assert.deepEqual(await t.list(), []);
});

test("scp: an upload that fails ends, says why and leaves nothing behind", { timeout: 20_000 }, async () => {
  const src = join(dir, "source.bin");
  writeFileSync(src, randomBytes(5 * 1024 * 1024)); // more than the other side takes without an answer
  const failing = join(dir, "failing");
  for (const [what, reason] of [
    ["disk full", /No space left/],
    ["connection lost", /connection closed/],
    ["scp killed", /connection closed: Killed/],
    ["connection lost at the rename", /connection closed/],
  ] as const) {
    trouble = what;
    await assert.rejects(target({ directory: failing }).upload(src, "a.tar.gz"), reason, what);
    assert.deepEqual(readdirSync(failing), [], what);
  }
  connections = 0;
  await assert.rejects(target({ password: "wrong" }).upload(src, "a.tar.gz"), /authentication/i);
  assert.equal(connections, 1, "nothing to clear up, and a server can lock out who keeps trying");
});

test("scp: a download that cannot be saved is an error like any other", { timeout: 20_000 }, async () => {
  const t = target({ directory: join(dir, "saving") });
  await t.list(); // makes the folder
  writeFileSync(join(dir, "saving", "a.tar.gz"), "content");
  await assert.rejects(t.download("a.tar.gz", join(dir, "no such folder", "copy.bin")), /ENOENT/);
});

test("scp: a wrong password, another host key and no server give an error", async () => {
  await assert.rejects(target({ password: "wrong" }).list(), /authentication/i);
  await assert.rejects(target({ hostKeySha256: "SHA256:AAAA" }).list(), /Host key mismatch/);
  await assert.rejects(target({ port: 1 }).list(), /ECONNREFUSED/);
});

test("scp: the first connection stores the host key, a test leaves that to the form", async () => {
  const saved: Record<string, unknown>[] = [];
  const config = { host: "127.0.0.1", port: (server.address() as AddressInfo).port, username: "rond", authMethod: "password", password: "secret", directory: join(dir, "pinned") };
  const t = createTarget("scp", config, { saveConfig: (patch) => void saved.push(patch) });
  const { hostKeySha256 } = await t.test();
  assert.deepEqual(saved, []);
  await t.list();
  await t.list();
  assert.deepEqual(saved, [{ hostKeySha256 }]);
});

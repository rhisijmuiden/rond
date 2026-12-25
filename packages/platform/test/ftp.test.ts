/** The FTP target against a small FTP server in this process, so it also runs without a real one. */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import fs, { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buffer } from "node:stream/consumers";
import { mock, test } from "node:test";
import { setTimeout } from "node:timers/promises";
import { createTarget } from "../src/index.ts";

const dir = mkdtempSync(join(tmpdir(), "rond-ftp-"));
/** What the server has. */
const files = new Map<string, Buffer>();
/** What goes wrong with an upload: before it begins, or halfway. The server keeps what it had until then. */
let trouble: "not allowed" | "disk full" | "connection lost" | null = null;
let signIns = 0;

/** Counts from here on, because basic-ftp keeps the function that is there when it is loaded: at the first connection. */
const { mock: closed } = mock.method(fs, "close");
/** Our own file, after a transfer that failed. Twice is wrong too: by then its number can be another file or connection. */
const closedOnce = async () => {
  for (let i = 0; !closed.callCount() && i < 200; i++) await setTimeout(10);
  assert.equal(closed.callCount(), 1, "the file is closed once");
};

const server = createServer((control) => {
  const say = (line: string) => void control.write(`${line}\r\n`);
  let data: Promise<Socket>;
  let from = "";
  control.on("error", () => undefined);
  say("220 ready");
  // The client sends one command and waits for the answer, so what comes in is always one whole line.
  control.setEncoding("utf8").on("data", async (line: string) => {
    const [, command, name = ""] = /^(\S+) ?(.*)\r\n/.exec(line)!;
    switch (command) {
      case "USER":
        signIns++;
        return say("331 and the password?");
      case "PASS":
        return say(name === "secret" ? "230 come in" : "530 no");
      case "EPSV": {
        const passive = createServer().listen(0, "127.0.0.1");
        await once(passive, "listening");
        data = once(passive, "connection").then(([socket]) => (passive.close(), (socket as Socket).on("error", () => undefined)));
        return say(`229 come in (|||${(passive.address() as AddressInfo).port}|)`);
      }
      case "LIST":
      case "RETR": {
        const list = [...files].map(([file, content]) => `-rw-r--r-- 1 rond rond ${content.length} Dec 25 03:00 ${file}\r\n`).join("");
        say("150 here it comes");
        (await data).end(command === "LIST" ? list : files.get(name)!);
        return say("226 done");
      }
      case "STOR": {
        const socket = await data;
        if (trouble === "not allowed") {
          socket.destroy();
          return say("553 not allowed");
        }
        say("150 go ahead");
        if (trouble) {
          files.set(name, (await once(socket, "data"))[0] as Buffer);
          socket.destroy();
          return trouble === "disk full" ? say("552 disk full") : control.destroy();
        }
        files.set(name, await buffer(socket));
        return say("226 kept");
      }
      case "RNFR":
        from = name;
        return say("350 to what?");
      case "RNTO":
        files.set(name, files.get(from)!);
        files.delete(from);
        return say("250 renamed");
      case "DELE":
        return say(files.delete(name) ? "250 gone" : "550 no such file");
      default:
        return say("200 fine");
    }
  });
});

test.before(() => new Promise<void>((r) => server.listen(0, "127.0.0.1", r)));
test.after(() => {
  server.close();
  rmSync(dir, { recursive: true, force: true });
});
const source = join(dir, "source.bin");
writeFileSync(source, randomBytes(3 * 1024 * 1024 + 11));
const target = (password = "secret") => createTarget("ftp", { host: "127.0.0.1", port: (server.address() as AddressInfo).port, username: "rond", password, directory: "/back ups" });

test("ftp: upload, list, download and remove", async () => {
  await target().upload(source, "a.tar.gz");
  assert.deepEqual(await target().list(), [{ name: "a.tar.gz", size: 3 * 1024 * 1024 + 11 }]);
  await target().download("a.tar.gz", join(dir, "copy.bin"));
  assert.ok(readFileSync(join(dir, "copy.bin")).equals(readFileSync(source)));
  await target().remove("a.tar.gz");
  assert.deepEqual(await target().list(), []);
});

test("ftp: an upload that fails leaves nothing behind", { timeout: 20_000 }, async () => {
  for (trouble of ["not allowed", "disk full", "connection lost"] as const) {
    closed.resetCalls();
    await assert.rejects(target().upload(source, "a.tar.gz"));
    assert.deepEqual([...files.keys()], [], trouble);
    await closedOnce();
  }
  signIns = 0;
  await assert.rejects(target("wrong").upload(source, "a.tar.gz"), /530 no/);
  assert.equal(signIns, 1, "nothing to clear up, and a server can lock out who keeps trying");
});

test("ftp: trouble with our own file is an error like any other", { timeout: 20_000 }, async (t) => {
  files.set("a.tar.gz", readFileSync(source));
  await assert.rejects(target().download("a.tar.gz", join(dir, "nowhere", "copy.bin")), { code: "ENOENT" });
  await assert.rejects(target().upload(join(dir, "nowhere"), "b.tar.gz"), { code: "ENOENT" });

  t.mock.method(fs, "write", (...args: unknown[]) => (args.at(-1) as (err: Error) => void)(new Error("our disk is full")));
  closed.resetCalls();
  await assert.rejects(target().download("a.tar.gz", join(dir, "half.bin")), /our disk is full/);
  await closedOnce();
});

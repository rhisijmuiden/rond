import type { Client } from "basic-ftp";
import { once } from "node:events";
import { createReadStream, createWriteStream, type ReadStream, type WriteStream } from "node:fs";
import { posix } from "node:path";
import { Readable } from "node:stream";
import type { BackupTarget, FtpConfig, RemoteFile } from "./types.js";

export class FtpTarget implements BackupTarget {
  constructor(private cfg: FtpConfig, private secure: boolean) {}

  private async connect<T>(fn: (c: Client) => Promise<T>): Promise<T> {
    const { Client } = await import("basic-ftp"); // only when it is used
    const c = new Client(30_000);
    const implicit = this.secure && this.cfg.tlsMode === "implicit";
    try {
      await c.access({
        host: this.cfg.host,
        port: this.cfg.port ?? (implicit ? 990 : 21),
        user: this.cfg.username,
        password: this.cfg.password,
        secure: this.secure ? (implicit ? "implicit" : true) : false,
        secureOptions: this.secure ? { rejectUnauthorized: this.cfg.verifyCertificate, minVersion: "TLSv1.2", servername: this.cfg.host } : undefined,
      });
      await c.ensureDir(this.cfg.directory || "/");
      return await fn(c);
    } finally {
      c.close();
    }
  }

  async test() {
    return this.connect(async (c) => {
      const probe = `.rond-write-test-${Date.now()}`;
      await c.uploadFrom(Readable.from(["ok"]), probe);
      await c.remove(probe);
      const pwd = await c.pwd();
      return { details: `${this.secure ? "FTPS" : "FTP"} ok, directory ${pwd}` };
    });
  }

  upload(localPath: string, remoteName: string) {
    const part = `${remoteName}.part`;
    let connected = false;
    return this.connect(async (c) => {
      connected = true;
      await transfer(createReadStream(localPath), (file) => c.uploadFrom(file, part));
      await c.rename(part, remoteName);
    }).catch(async (err) => {
      if (connected) await this.remove(part).catch(() => undefined); // over a new connection: the first one can be broken
      throw err;
    });
  }

  download(remoteName: string, localPath: string) {
    return this.connect((c) => transfer(createWriteStream(localPath), (file) => c.downloadTo(file, posix.basename(remoteName))));
  }

  list(): Promise<RemoteFile[]> {
    return this.connect(async (c) => (await c.list()).filter((f) => f.isFile).map((f) => ({ name: f.name, size: f.size })));
  }

  remove(remoteName: string) {
    return this.connect(async (c) => {
      await c.remove(remoteName);
    });
  }
}

/**
 * With streams of our own: given a path, basic-ftp closes the file twice when a transfer fails, and
 * the second time its number can already be another file or connection.
 */
async function transfer<T extends ReadStream | WriteStream>(file: T, run: (file: T) => Promise<unknown>): Promise<void> {
  try {
    await once(file, "open"); // or the reason why it cannot be opened
    await run(file);
  } finally {
    file.destroy(); // a transfer that never began leaves it open
  }
}

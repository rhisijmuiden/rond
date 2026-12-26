import { createCipheriv, createDecipheriv, randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";

const runScrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number, opts: object) => Promise<Buffer>;
/** The cost OWASP advises in its variant with 32 MB per sign-in. Stored with every hash, so it can go up later. */
const COST = { N: 2 ** 15, r: 8, p: 3 };
const MAX_MEMORY = 64 * 1024 * 1024;

/** Secret box used to encrypt credentials (SMTP, backup targets, tokens) at rest. */
export class SecretBox {
  private key: Buffer;
  constructor(confDir: string) {
    const file = join(confDir, "secret.key");
    if (!existsSync(file)) writeFileSync(file, randomBytes(32).toString("base64"), { mode: 0o600 });
    this.key = Buffer.from(readFileSync(file, "utf8").trim(), "base64");
  }
  encrypt(plain: string): string {
    const iv = randomBytes(12);
    const c = createCipheriv("aes-256-gcm", this.key, iv);
    const data = Buffer.concat([c.update(plain, "utf8"), c.final()]);
    return `enc:v1:${Buffer.concat([iv, c.getAuthTag(), data]).toString("base64")}`;
  }
  decrypt(value: string): string {
    if (!value) return "";
    // Never pass on something that was not made here: a cookie can hold anything.
    if (!value.startsWith("enc:v1:")) throw new Error("Not an encrypted value");
    const raw = Buffer.from(value.slice(7), "base64");
    const d = createDecipheriv("aes-256-gcm", this.key, raw.subarray(0, 12), { authTagLength: 16 });
    d.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString("utf8");
  }
}

/**
 * Two at a time, the others wait for their turn. A hash keeps a thread busy for a fifth of a second, and Node has only four:
 * pages, pictures and host names need those as well. Strangers who try passwords must not get them all.
 */
const lanes: Promise<unknown>[] = [Promise.resolve(), Promise.resolve()];
const scrypt: typeof runScrypt = (...args) => {
  const hash = lanes.shift()!.then(() => runScrypt(...args));
  lanes.push(hash.catch(() => undefined));
  return hash;
};

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scrypt(password, salt, 64, { ...COST, maxmem: MAX_MEMORY });
  return ["scrypt", COST.N, COST.r, COST.p, salt.toString("base64"), hash.toString("base64")].join("$");
}

/** Matches no password, and takes as long to find out as a real one. */
export const NO_PASSWORD = ["scrypt", COST.N, COST.r, COST.p, "AAAA", "A".repeat(86)].join("$");

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [algo, N, r, p, saltB64, hashB64] = stored.split("$");
  if (algo !== "scrypt" || !saltB64 || !hashB64) return false;
  const expected = Buffer.from(hashB64, "base64");
  const actual = await scrypt(password, Buffer.from(saltB64, "base64"), expected.length, { N: Number(N), r: Number(r), p: Number(p), maxmem: MAX_MEMORY });
  return timingSafeEqual(actual, expected);
}

export const randomToken = (bytes = 32) => randomBytes(bytes).toString("base64url");

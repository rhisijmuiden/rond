import { SESSION_COOKIE, serializeRoles, startSession, type Role } from "@rond/platform";
import assert from "node:assert/strict";
import { browser, startTestPlatform, type TestPlatform } from "../../../packages/platform/test/helpers.ts";
import { PLATFORM_OPTIONS } from "../server/app.ts";
import type { Ticket } from "../server/ticket-view.ts";

export type { TestPlatform };
export const startRond = (root?: string) => startTestPlatform({ ...PLATFORM_OPTIONS, root });

export type Somebody = ReturnType<typeof somebody>;

/** Adds a person and signs in, without the time that a password costs. The name is also the user name. */
export function somebody(t: TestPlatform, name: string, roles: Role[] = [], extra: { email?: string | null; language?: "en" | "nl" } = {}) {
  const { db } = t.p.ctx;
  const { email = `${name}@example.com`, language = "en" } = extra;
  const id = Number(
    db.prepare("INSERT INTO users (username, password_hash, display_name, email, roles, language) VALUES (?, '!', ?, ?, ?, ?)").run(name, name, email, serializeRoles(roles), language).lastInsertRowid,
  );
  const call = browser(t.p);
  call.cookies.set(SESSION_COOKIE, startSession(db, id));
  return Object.assign(call, { id, person: { id, name } });
}

/** Expects this status, and gives the body. */
export async function ok<T = Ticket>(answer: Promise<{ status: number; body: unknown }>, status = 200): Promise<T> {
  const res = await answer;
  assert.equal(res.status, status, JSON.stringify(res.body));
  return res.body as T;
}
/** Expects this error, and nothing more in the answer than its code. */
export async function refused(answer: Promise<{ status: number; body: { error?: string } }>, status: number, code: string) {
  const res = await answer;
  assert.deepEqual([res.status, res.body.error], [status, code], JSON.stringify(res.body));
}

export async function report(who: Somebody, fields: Record<string, unknown> = {}): Promise<number> {
  return (await ok<{ id: number }>(who("POST", "/api/tickets", { categoryId: 1, title: "No sound", body: "Nothing on microphone 2", ...fields }), 201)).id;
}

/** Sends a picture and gives its id. */
export async function upload(who: Somebody, data = png(), name = "screen.png"): Promise<string> {
  return (await ok<{ id: string }>(who("POST", `/api/attachments?name=${encodeURIComponent(name)}`, data, { "content-type": "image/png" }), 201)).id;
}

/** Sends the small version of a picture. */
export const uploadSmall = (who: Somebody, id: string, data = jpeg(384, 288)) => who("PUT", `/api/attachments/${id}/small`, data, { "content-type": "image/jpeg" });

// Only the parts of a picture that Rond reads: the rest is made up.

const u16 = (n: number) => Buffer.from([n >> 8, n & 255]);
const u32 = (n: number) => Buffer.concat([u16(n >>> 16), u16(n & 0xffff)]);
const little = (n: number, bytes: number) => Buffer.from(Array.from({ length: bytes }, (_, i) => (n >>> (8 * i)) & 255));

export const png = (width = 640, height = 480) =>
  Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), u32(13), Buffer.from("IHDR"), u32(width), u32(height), Buffer.from([8, 2, 0, 0, 0]), u32(0), u32(0), Buffer.from("IEND"), u32(0xae426082)]);

const segment = (marker: number, content: Buffer) => Buffer.concat([Buffer.from([0xff, marker]), u16(content.length + 2), content]);
/** With what cameras put before the size: a small preview (a JPEG in itself), tables and bytes to fill up. */
export const jpeg = (width = 640, height = 480, sof = 0xc0) =>
  Buffer.concat([
    Buffer.from("ffd8", "hex"),
    segment(0xe1, Buffer.concat([Buffer.from("Exif\0\0"), Buffer.from("ffd8ffc0001108000a000a03", "hex")])),
    segment(0xc4, Buffer.alloc(20)),
    Buffer.from([0xff, 0xff]),
    segment(sof, Buffer.concat([Buffer.from([8]), u16(height), u16(width), Buffer.alloc(10)])),
    segment(0xda, Buffer.alloc(10)),
    Buffer.from("0011ffd9", "hex"),
  ]);

const webp = (kind: string, content: Buffer) => Buffer.concat([Buffer.from("RIFF"), little(content.length + 12, 4), Buffer.from(`WEBP${kind}`), little(content.length, 4), content]);
export const webpLossy = (width = 640, height = 480) => webp("VP8 ", Buffer.concat([Buffer.from("0000009d012a", "hex"), little(width | 0x4000, 2), little(height | 0x4000, 2)]));
export const webpLossless = (width = 640, height = 480) => webp("VP8L", Buffer.concat([Buffer.from([0x2f]), little((width - 1) | ((height - 1) << 14), 4)]));
export const webpExtended = (width = 640, height = 480) => webp("VP8X", Buffer.concat([Buffer.from([0x10, 0, 0, 0]), little(width - 1, 3), little(height - 1, 3)]));

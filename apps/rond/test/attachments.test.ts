import assert from "node:assert/strict";
import fs, { existsSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { syncBuiltinESMExports } from "node:module";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { test } from "node:test";
import { SESSION_COOKIE } from "@rond/platform";
import { AttachmentStore, type Attachment } from "../server/attachments.ts";
import { jpeg, ok, png, refused, report, somebody, startRond, upload, webpLossless, type Somebody, type TestPlatform } from "./helpers.ts";

let t: TestPlatform;
let [jan, other, fixer] = [] as unknown as Somebody[];
test.beforeEach(async () => {
  t = await startRond();
  [jan, other, fixer] = [somebody(t, "jan"), somebody(t, "other"), somebody(t, "fixer", ["fixer"])];
});
test.afterEach(() => t.stop());

const folder = () => join(t.p.ctx.config.dataDir, "attachments");
const send = (who: Somebody, data: Buffer | undefined, type = "image/png", name = "a.png") => who("POST", `/api/attachments?name=${encodeURIComponent(name)}`, data, { "content-type": type });
const rows = () => (t.p.ctx.db.prepare("SELECT COUNT(*) AS n FROM attachments").get() as { n: number }).n;

test("the kind comes from the content, not from the name or what the sender says", async () => {
  const { id, ...picture } = await ok<Attachment>(send(jan, jpeg(800, 600), "text/html", "C:\\photos\\page.html"), 201);
  assert.deepEqual(picture, { name: "page.html.jpg", type: "image/jpeg", size: jpeg().length, width: 800, height: 600 });
  assert.match(id, /^[0-9a-f]{32}$/);
  assert.deepEqual(readdirSync(folder()), [id]);
  for (const type of ["image/webp", "application/json", "application/octet-stream"]) assert.equal((await ok<Attachment>(send(jan, webpLossless(), type), 201)).type, "image/webp");

  await refused(send(jan, Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'><script/></svg>"), "image/svg+xml"), 415, "attachment_type");
  await refused(send(jan, png().subarray(0, 30)), 415, "attachment_type");
  await refused(send(jan, Buffer.alloc(0)), 415, "attachment_type");
  await refused(send(jan, undefined), 415, "attachment_type");
  await refused(send(jan, png(10_000, 5_001)), 400, "attachment_dimensions");
  await refused(send(jan, png(0, 5)), 400, "attachment_dimensions");
  assert.equal((await ok<Attachment>(send(jan, png(10_000, 5_000)), 201)).width, 10_000);
  assert.deepEqual([rows(), readdirSync(folder()).length], [5, 5], "nothing is left of what was refused");
});

test("at most 10 MB, also when the sender does not say how much is coming; other routes keep their own limit", async () => {
  const MB = 1024 * 1024;
  await ok(send(jan, Buffer.concat([png(), Buffer.alloc(10 * MB - png().length)])), 201);
  await refused(send(jan, Buffer.concat([png(), Buffer.alloc(10 * MB)])), 413, "attachment_too_large");
  assert.equal((await jan("POST", "/api/tickets", { categoryId: 1, title: "Large", body: "x".repeat(6 * MB) })).status, 413);

  await t.p.server.listen({ port: 0, host: "127.0.0.1" });
  const { port } = t.p.server.server.address() as AddressInfo;
  const headers = { cookie: `${SESSION_COOKIE}=${jan.cookies.get(SESSION_COOKIE)}`, "content-type": "image/png", "transfer-encoding": "chunked" };
  const status = await new Promise<number | undefined>((resolve, reject) => {
    const req = request({ port, host: "127.0.0.1", method: "POST", path: "/api/attachments", headers }, (res) => (res.resume(), resolve(res.statusCode)));
    req.on("error", reject);
    req.write(png());
    for (let i = 0; i < 11; i++) req.write(Buffer.alloc(MB));
    req.end();
  });
  assert.equal(status, 413);
  assert.equal(rows(), 1);
});

test("a picture goes to the disk while it comes in, and is gone when the sender goes away halfway", async () => {
  await t.p.server.listen({ port: 0, host: "127.0.0.1" });
  const { port } = t.p.server.server.address() as AddressInfo;
  const headers = { cookie: `${SESSION_COOKIE}=${jan.cookies.get(SESSION_COOKIE)}`, "content-type": "image/png", "content-length": 5_000_000 };
  const coming = () => readdirSync(t.p.ctx.config.dataDir).filter((name) => name.startsWith(".attachment-"));
  const until = async (done: () => boolean) => {
    for (let i = 0; i < 500 && !done(); i++) await new Promise((resolve) => setTimeout(resolve, 10));
    assert.ok(done());
  };
  const errors: unknown[] = [];
  t.p.ctx.log.error = ((about: unknown) => void errors.push(about)) as typeof t.p.ctx.log.error;
  const requests = Array.from({ length: 20 }, () => {
    const req = request({ port, host: "127.0.0.1", method: "POST", path: "/api/attachments", headers });
    req.on("error", () => undefined);
    req.write(Buffer.concat([png(), Buffer.alloc(1_000_000)]));
    return req;
  });
  await until(() => coming().length === 20 && coming().every((name) => statSync(join(t.p.ctx.config.dataDir, name)).size > 900_000));
  await refused(send(jan, png()), 429, "too_many_uploads");
  for (const req of requests) req.destroy();
  await until(() => coming().length === 0);
  await ok(send(jan, png()), 201);
  assert.deepEqual([rows(), readdirSync(folder()).length, errors], [1, 1, []]);
});

test("pictures leave 500 MB of the disk free; everything else goes on", async (ctx) => {
  const disk = { bsize: 4096, bavail: 0 };
  ctx.mock.method(fs, "statfsSync", () => disk);
  syncBuiltinESMExports();
  ctx.after(() => (ctx.mock.restoreAll(), syncBuiltinESMExports()));
  const id = await report(jan);
  await refused(send(jan, Buffer.concat([png(), Buffer.alloc(11 * 1024 * 1024)])), 507, "disk_full"); // and not 413: nothing was read
  await ok(jan("POST", `/api/tickets/${id}/messages`, { body: "Then without a picture" }));
  disk.bavail = (500 * 1024 * 1024) / disk.bsize - 1;
  await refused(send(jan, png()), 507, "disk_full");
  disk.bavail++;
  await ok(send(jan, png()), 201);
});

test("names are safe to show and to save under", async () => {
  const cases: [string, string, string][] = [
    ["Schermafbeelding 2026-12-24 om 12.30.15.png", "Schermafbeelding 2026-12-24 om 12.30.15.png", "Schermafbeelding_2026-12-24_om_12.30.15.png"],
    ["IMG_1.HEIC", "IMG_1.png", "IMG_1.png"],
    ['café "1"\r\nX-Bad: 1; é.png', 'café "1"X-Bad: 1; é.png', "caf___1_X-Bad__1___.png"],
    ["../../etc/passwd", "passwd.png", "passwd.png"],
    ["gpj.\u202egnp.exe", "gpj.gnp.exe.png", "gpj.gnp.exe.png"],
    ["", "screenshot.png", "screenshot.png"],
    ["😀".repeat(200), `${"😀".repeat(100)}.png`, `${"__".repeat(100)}.png`],
  ];
  for (const [given, name, plain] of cases) {
    const id = await upload(jan, png(), given);
    const { headers } = await jan("GET", `/api/attachments/${id}`);
    assert.equal(headers["content-disposition"], `inline; filename="${plain}"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`);
  }
  assert.equal((await jan("POST", "/api/attachments?name=a&name=b", png())).status, 400);
});

test("a picture is served as what it is, and a page in it could do nothing", async () => {
  const data = jpeg();
  const id = await upload(jan, data);
  const res = await t.p.server.inject({ method: "GET", url: `/api/attachments/${id}`, headers: { cookie: `${SESSION_COOKIE}=${jan.cookies.get(SESSION_COOKIE)}` } });
  assert.deepEqual([res.statusCode, res.headers["content-type"], res.headers["content-length"]], [200, "image/jpeg", String(data.length)]);
  assert.ok(res.rawPayload.equals(data));
  assert.equal(res.headers["x-content-type-options"], "nosniff");
  const policies = String(res.headers["content-security-policy"]).split(", ");
  assert.equal(policies.length, 2, "the usual one and an extra one");
  assert.match(policies[0]!, /frame-ancestors 'none'/);
  assert.equal(policies[1], "sandbox; default-src 'none'");
});

test("an upload is only for the person who made it, until it is in a ticket", async () => {
  const id = await upload(jan);
  for (const who of [other, fixer]) {
    await refused(who("GET", `/api/attachments/${id}`), 404, "not_found");
    await refused(who("DELETE", `/api/attachments/${id}`), 404, "not_found");
    await refused(who("POST", "/api/tickets", { categoryId: 1, title: "Mine now", body: "x", attachmentIds: [id] }), 400, "attachment_unknown");
  }
  const ticket = await report(jan, { attachmentIds: [id] });
  assert.equal((await jan("GET", `/api/attachments/${id}`)).status, 200);
  assert.equal((await fixer("GET", `/api/attachments/${id}`)).status, 200);
  await refused(other("GET", `/api/attachments/${id}`), 404, "not_found");
  await refused(other("DELETE", `/api/attachments/${id}`), 404, "not_found");
  for (const who of [jan, fixer]) await refused(who("DELETE", `/api/attachments/${id}`), 403, "forbidden");

  // One time only, and a report that is refused does not use anything up.
  await refused(jan("POST", `/api/tickets/${ticket}/messages`, { body: "again", attachmentIds: [id] }), 400, "attachment_unknown");
  const next = await upload(jan);
  for (const wrong of [[next, next], [next, id], [next, "nope"]]) await refused(jan("POST", "/api/tickets", { categoryId: 1, title: "Twice", body: "x", attachmentIds: wrong }), 400, "attachment_unknown");
  assert.equal((await jan("POST", "/api/tickets", { categoryId: 1, title: "Seven", body: "x", attachmentIds: Array(7).fill(next) })).body.error, "validation_failed");
  assert.equal((await ok<{ tickets: unknown[] }>(jan("GET", "/api/tickets/mine"))).tickets.length, 1);
  assert.deepEqual(await ok(jan("DELETE", `/api/attachments/${next}`)), { ok: true });
  await refused(jan("GET", `/api/attachments/${next}`), 404, "not_found");
  assert.deepEqual(readdirSync(folder()), [id]);
});

test("pictures stay in the order they were given, with the report or the message they belong to", async () => {
  const [a, b, c, d] = [await upload(jan), await upload(jan), await upload(jan), await upload(jan)];
  const id = await report(jan, { attachmentIds: [c, a] });
  const ticket = await ok(jan("POST", `/api/tickets/${id}/messages`, { body: "Two more", attachmentIds: [d, b] }));
  assert.deepEqual(ticket.attachments.map((x) => x.id), [c, a]);
  assert.deepEqual(ticket.messages[0]!.attachments.map((x) => x.id), [d, b]);
  assert.deepEqual(Object.keys(ticket.attachments[0]!).sort(), ["height", "id", "name", "size", "type", "width"]);
});

test("20 uploads that are not used yet, also when they come at the same time", async () => {
  const answers = await Promise.all(Array.from({ length: 30 }, () => send(jan, png())));
  assert.deepEqual([answers.filter((a) => a.status === 201).length, answers.filter((a) => a.body.error === "too_many_uploads").length], [20, 10]);
  assert.equal(readdirSync(folder()).length, 20);
  await refused(send(jan, png()), 429, "too_many_uploads");
  await ok(send(other, png()), 201);
  await report(jan, { attachmentIds: [answers.find((a) => a.status === 201)!.body.id] });
  await ok(send(jan, png()), 201);
});

test("clearing up: what nobody used for a day, and files that no row knows about", async () => {
  const store = new AttachmentStore(t.p);
  const [used, old, fresh] = [await upload(jan), await upload(jan), await upload(jan)];
  await report(jan, { attachmentIds: [used] });
  t.p.ctx.db.prepare("UPDATE attachments SET created_at = ? WHERE id != ?").run(new Date(Date.now() - 24.1 * 3600_000).toISOString(), fresh);
  writeFileSync(join(folder(), "left-behind"), "x");
  const running = t.p.backup as unknown as { running: boolean };
  running.running = true;
  store.cleanUp();
  assert.equal(readdirSync(folder()).length, 4, "a backup that is busy counts on the files it saw");
  running.running = false;
  store.cleanUp();
  assert.deepEqual(readdirSync(folder()).sort(), [used, fresh].sort());
  await refused(jan("GET", `/api/attachments/${old}`), 404, "not_found");
});

test("deleting a ticket for good deletes its pictures", async () => {
  const admin = somebody(t, "boss", ["admin"]);
  const id = await report(jan, { attachmentIds: [await upload(jan)] });
  await ok(fixer("POST", `/api/tickets/${id}/messages`, { body: "For us", note: true, attachmentIds: [await upload(fixer)] }));
  const other = await upload(jan);
  assert.equal(readdirSync(folder()).length, 3);
  assert.deepEqual(await ok(admin("DELETE", `/api/tickets/${id}`)), { ok: true });
  assert.deepEqual([readdirSync(folder()), rows()], [[other], 1]);
  assert.ok(existsSync(join(folder(), other)));
});

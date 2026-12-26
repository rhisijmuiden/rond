/** Security headers, which proxies are believed, and what unknown addresses answer. */
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { connect, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";
import { stopServer } from "../src/index.ts";
import { ADMIN, browser, signedIn, startTestPlatform, type TestPlatform } from "./helpers.ts";

const web = mkdtempSync(join(tmpdir(), "rond-web-"));
mkdirSync(join(web, "assets"));
writeFileSync(join(web, "index.html"), "<!doctype html><title>Web app</title>");
writeFileSync(join(web, "assets", "app.js"), "export {};");
writeFileSync(join(web, "assets", "app.js.br"), "brotli version");
writeFileSync(join(web, "assets", "app.js.gz"), "gzip version");

let withWeb: TestPlatform;
let apiOnly: TestPlatform;
test.before(async () => {
  withWeb = await startTestPlatform({ webDir: web });
  apiOnly = await startTestPlatform({ webDir: join(web, "missing"), env: { ROND_TRUST_PROXY: "off" } });
});
test.after(async () => {
  await withWeb.stop();
  await apiOnly.stop();
  rmSync(web, { recursive: true, force: true });
});

test("security headers are on pages, files, answers and errors", async () => {
  const b = browser(withWeb.p);
  for (const url of ["/", "/people", "/assets/app.js", "/assets/missing.js", "/api/auth/status", "/api/users"]) {
    const { headers } = await b("GET", url);
    const csp = String(headers["content-security-policy"]);
    assert.match(csp, /default-src 'self'/, url);
    assert.match(csp, /script-src 'self'(;|$)/, url);
    assert.match(csp, /frame-ancestors 'none'/, url);
    assert.doesNotMatch(csp, /unsafe|\*|https?:/, url);
    assert.ok(headers["permissions-policy"], url);
    assert.equal(headers["x-content-type-options"], "nosniff", url);
    assert.equal(headers["cross-origin-opener-policy"], "same-origin", url);
    assert.equal(headers["cross-origin-resource-policy"], "same-origin", url);
    assert.equal(headers["strict-transport-security"], undefined, "no HSTS over plain http");
    assert.equal(headers["cache-control"] === "no-store", url.startsWith("/api/"), url);
  }
  const https = await b("GET", "/", undefined, { "x-forwarded-proto": "https" });
  assert.match(String(https.headers["strict-transport-security"]), /max-age=\d{7,}/);
});

test("whoever is signed in hears which version answers, so a page that stays open notices an update. A visitor does not", async () => {
  const visitor = browser(withWeb.p);
  const admin = await signedIn(withWeb.p);
  for (const url of ["/api/auth/status", "/api/users", "/api/missing"]) {
    assert.equal((await admin("GET", url)).headers["x-rond-version"], withWeb.p.ctx.config.version, url);
    assert.equal((await visitor("GET", url)).headers["x-rond-version"], undefined, url);
  }
  assert.equal((await visitor("GET", "/")).headers["x-rond-version"], undefined);
});

test("files with a hash in the name are kept by the browser, pages are asked for again, compressed versions are used", async () => {
  const b = browser(withWeb.p);
  const get = async (url: string, encoding?: string) => {
    const { status, headers, body } = await b("GET", url, undefined, encoding ? { "accept-encoding": encoding } : {});
    return { status, body, cache: headers["cache-control"], encoding: headers["content-encoding"], type: String(headers["content-type"]), vary: headers.vary, etag: String(headers.etag) };
  };
  const year = "public, max-age=31536000, immutable";
  const [br, gz, plain] = [await get("/assets/app.js", "gzip, deflate, br"), await get("/assets/app.js", "gzip"), await get("/assets/app.js")];
  assert.deepEqual([br.body, br.encoding, br.cache], ["brotli version", "br", year]);
  assert.deepEqual([gz.body, gz.encoding, gz.cache], ["gzip version", "gzip", year]);
  assert.deepEqual([plain.body, plain.encoding, plain.cache], ["export {};", undefined, year]);
  for (const r of [br, gz, plain]) {
    assert.match(r.type, /javascript/);
    assert.match(String(r.vary), /accept-encoding/i);
  }
  assert.equal((await get("/assets/app.js.br")).status, 404, "only reachable as the file they belong to");
  // Also for addresses of the web app itself, or people keep an old version after an update.
  for (const url of ["/", "/index.html", "/people/12"]) {
    const page = await get(url, "gzip, br");
    assert.deepEqual([page.status, page.cache], [200, "no-cache"], url);
    assert.match(page.body, /Web app/);
    assert.equal((await b("GET", url, undefined, { "if-none-match": page.etag })).status, 304, url);
  }
});

test("X-Forwarded headers only count from a proxy nearby", async () => {
  const login = async (t: TestPlatform, remoteAddress: string) =>
    String((await browser(t.p, { remoteAddress, headers: { "x-forwarded-proto": "https" } })("POST", "/api/auth/login", ADMIN)).headers["set-cookie"]);
  for (const near of ["127.0.0.1", "10.1.2.3", "192.168.1.5"]) assert.match(await login(withWeb, near), /Secure/, near);
  assert.doesNotMatch(await login(withWeb, "203.0.113.9"), /Secure/);
  assert.doesNotMatch(await login(apiOnly, "127.0.0.1"), /Secure/, "ROND_TRUST_PROXY=off");
});

test("with https the session is in a cookie that no other name under our domain can set", async () => {
  const b = browser(withWeb.p, { headers: { "x-forwarded-proto": "https" } });
  const cookie = String((await b("POST", "/api/auth/login", ADMIN)).headers["set-cookie"]);
  // What browsers want with this name, or they refuse it.
  assert.match(cookie, /^__Host-rond_session=/);
  assert.match(cookie, /; Path=\/;.*; Secure/);
  assert.doesNotMatch(cookie, /Domain/);
  assert.equal((await b("GET", "/api/users")).status, 200);
  const session = b.cookies.get("__Host-rond_session")!;
  b.cookies.clear();
  b.cookies.set("rond_session", session); // the name that such a page can set
  assert.equal((await b("GET", "/api/users")).status, 401);
});

test("a visitor from outside cannot dodge the sign-in limit with X-Forwarded-For", async () => {
  const t = await startTestPlatform();
  try {
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) statuses.push((await browser(t.p, { remoteAddress: "203.0.113.9", headers: { "x-forwarded-for": `198.51.100.${i}` } })("POST", "/api/auth/login", { username: "admin", password: "wrong" })).status);
    assert.deepEqual([statuses[9], statuses[10]], [401, 429]);
  } finally {
    await t.stop();
  }
});

test("a page does not wait for a crowd that tries passwords", async () => {
  let checked = 0;
  // Every attempt comes from another address, so no limit holds them back.
  const crowd = Array.from({ length: 12 }, async (_, i) => {
    assert.equal((await browser(withWeb.p, { remoteAddress: `198.51.100.${i}` })("POST", "/api/auth/login", { username: `made-up-${i}`, password: "wrong" })).status, 401);
    checked++;
  });
  await Promise.race(crowd);
  assert.match((await browser(withWeb.p)("GET", "/")).body, /Web app/);
  assert.ok(checked < 6, `${checked} passwords were checked before the page came`);
  await Promise.all(crowd);
});

test("unknown addresses: JSON 404 for the API, the web app for pages", async () => {
  for (const t of [withWeb, apiOnly]) {
    const admin = await signedIn(t.p);
    const r = await admin("GET", "/api/nothing/here");
    assert.deepEqual([r.status, r.body], [404, { error: "not_found" }]);
    assert.equal((await admin("POST", "/api/auth/setup", { username: "x", password: "y" })).status, 404);
  }
  const b = browser(withWeb.p);
  assert.match((await b("GET", "/people/12")).body, /Web app/);
  assert.equal((await b("GET", "/assets/missing.js")).status, 404);
  assert.equal((await b("POST", "/people")).status, 404);
  assert.deepEqual((await browser(apiOnly.p)("GET", "/")).body, { error: "not_found" });
});

test("large texts are refused, and at an unknown address nobody reads what comes along", async () => {
  const b = browser(withWeb.p);
  // Half a JSON text, so whoever reads it answers 400.
  for (const url of ["/nowhere", "/api/auth/status"]) assert.equal((await b("POST", url, "{", { "content-type": "application/json" })).status, 404, url);
  const admin = await signedIn(withWeb.p);
  assert.equal((await admin("PUT", "/api/auth/profile", { displayName: "x".repeat(256 * 1024) })).status, 413);
});

test("only administrators see the text of an unexpected error", async () => {
  const t = await startTestPlatform({
    register: (server) => {
      server.get("/api/auth/boom", async () => {
        throw new Error("/secret/path");
      });
    },
  });
  try {
    const admin = await signedIn(t.p);
    assert.equal((await admin("GET", "/api/auth/boom")).body.message, "/secret/path");
    await admin("POST", "/api/users", { username: "jan", password: "0123456789ab", roles: [] });
    const jan = await signedIn(t.p, { username: "jan", password: "0123456789ab" });
    assert.deepEqual((await jan("GET", "/api/auth/boom")).body, { error: "error" });
  } finally {
    await t.stop();
  }
});

test("a request that changes something has to come from our own pages", async () => {
  const admin = await signedIn(withWeb.p);
  const status = async (method: string, site?: string) => (await admin(method, "/api/auth/profile", { language: "nl" }, site ? { "sec-fetch-site": site } : {})).status;
  // "same-site" is another name under our own domain; the browser sends the cookie along there.
  for (const site of ["same-site", "cross-site"]) assert.equal(await status("PUT", site), 403, site);
  for (const site of ["same-origin", "none", undefined]) assert.equal(await status("PUT", site), 200, site);
  assert.equal((await admin("GET", "/api/auth/status", undefined, { "sec-fetch-site": "cross-site" })).status, 200);
});

test("without Sec-Fetch-Site it goes by the name in Origin", async () => {
  const admin = await signedIn(withWeb.p);
  const status = async (origin: string, more = {}) => (await admin("PUT", "/api/auth/profile", { language: "nl" }, { host: "rond.example.com", origin, ...more })).status;
  for (const origin of ["https://www.example.com", "https://example.com", "https://rond.example.com.example.net", "null"]) assert.equal(await status(origin), 403, origin);
  for (const origin of ["https://rond.example.com", "https://rond.example.com:8443"]) assert.equal(await status(origin), 200, origin);

  const proxy = { host: "10.0.0.10:8080" }; // one that does not pass on the name that people use
  assert.equal(await status("https://rond.example.com", { ...proxy, "sec-fetch-site": "same-origin" }), 200);
  assert.equal(await status("https://rond.example.com", proxy), 403);
  assert.equal((await admin("PUT", "/api/settings/sso", { publicUrl: "https://rond.example.com" })).status, 200);
  assert.equal(await status("https://rond.example.com", proxy), 200, "the public address is ours as well");
  assert.equal(await status("https://www.example.com", proxy), 403);
});

test("stopping waits for what is busy, but not longer than ten seconds", async (ctx) => {
  const t = await startTestPlatform();
  const exit = ctx.mock.method(process, "exit", (() => undefined) as never);
  const exits = () => exit.mock.callCount();
  await t.p.server.listen({ port: 0, host: "127.0.0.1" });
  const phone = connect((t.p.server.server.address() as AddressInfo).port, "127.0.0.1");
  try {
    phone.write("POST /api/auth/login HTTP/1.1\r\nHost: rond\r\nContent-Type: application/json\r\nContent-Length: 100\r\n\r\n{");
    await once(t.p.server.server, "request");

    ctx.mock.timers.enable({ apis: ["setTimeout"] });
    stopServer(t.p.server);
    ctx.mock.timers.tick(9_999);
    for (let i = 0; i < 20; i++) await nextTurn();
    assert.equal(exits(), 0);
    ctx.mock.timers.tick(1);
    assert.equal(exits(), 1);
    phone.destroy();
    while (exits() < 2) await nextTurn(); // the other way to the end: nothing is busy any more
  } finally {
    ctx.mock.timers.reset();
    phone.destroy();
    await t.stop();
  }
});

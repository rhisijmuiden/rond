/** Who may do what: every route of the platform, tried as a visitor, a customer and with each role that is not admin. */
import assert from "node:assert/strict";
import { once } from "node:events";
import { request, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";
import { SESSION_COOKIE, hasRole, parseRoles, requireRole, serializeRoles } from "../src/index.ts";
import { allRoutes, browser, signedIn, signedInAs, startTestPlatform, type TestPlatform } from "./helpers.ts";

let t: TestPlatform;
test.before(async () => {
  t = await startTestPlatform({
    register: (server) => {
      server.get("/api/test/fixers", async (req) => (requireRole(req, "fixer"), { ok: true }));
      server.get("/api/test/leads", async (req) => (requireRole(req, "lead"), { ok: true }));
    },
  });
});
test.after(() => t.stop());

const PUBLIC = ["/api/auth/status", "/api/auth/login", "/api/auth/sso/login", "/api/auth/sso/callback", "/api/system/health"];
const SIGNED_IN = ["/api/auth/logout", "/api/auth/profile", "/api/auth/password", "/api/system/info"];

const routes = () => allRoutes(t.p).filter((r) => !r.url.startsWith("/api/test/") && r.method !== "HEAD");
const path = (url: string) => url.replace(/:\w+/g, "1");

test("the route list is complete enough to trust", () => {
  const urls = routes().map((r) => `${r.method} ${r.url}`);
  for (const u of ["GET /api/users", "PUT /api/users/:id", "DELETE /api/users/:id", "PUT /api/settings/sso", "POST /api/settings/mail/test", "GET /api/backup/runs", "POST /api/backup/restore", "GET /api/system/update", "POST /api/system/update/apply"])
    assert.ok(urls.includes(u), `${u} is missing from ${urls.join(", ")}`);
  assert.ok(!urls.some((u) => u.includes("/api/auth/setup")), "there is no public setup route");
});

test("without a session only the sign-in routes answer", async () => {
  const visitor = browser(t.p);
  for (const r of routes().filter((x) => !PUBLIC.includes(x.url))) {
    assert.equal((await visitor(r.method, path(r.url), {})).status, 401, `${r.method} ${r.url}`);
  }
  assert.equal((await visitor("POST", "/api/auth/setup", { username: "intruder", password: "0123456789ab" })).status, 401);
});

for (const roles of [[], ["fixer"], ["lead"], ["fixer", "lead"]]) {
  test(`${roles.join(" + ") || "customer"}: 403 on every admin route`, async () => {
    const user = await signedInAs(t.p, roles);
    const admin = routes().filter((r) => !PUBLIC.includes(r.url) && !SIGNED_IN.includes(r.url));
    assert.ok(admin.length >= 20);
    for (const r of admin) {
      const res = await user(r.method, path(r.url), {});
      assert.equal(res.status, 403, `${r.method} ${r.url}`);
      assert.equal(res.body.error, "forbidden");
    }
  });
}

test("roles do not imply each other, admin passes everything", async () => {
  const expect = async (roles: string[], fixers: number, leads: number) => {
    const u = await signedInAs(t.p, roles, `check-${roles.join("-") || "none"}`);
    assert.equal((await u("GET", "/api/test/fixers")).status, fixers);
    assert.equal((await u("GET", "/api/test/leads")).status, leads);
  };
  await expect([], 403, 403);
  await expect(["fixer"], 200, 403);
  await expect(["lead"], 403, 200);
  await expect(["admin"], 200, 200);
  assert.equal(hasRole(null, "fixer"), false);
  assert.equal(hasRole({ roles: [] }, "fixer"), false);
});

test("stored roles: unknown values never count", () => {
  assert.deepEqual(parseRoles('["admin","fixer","fixer","boss"]'), ["fixer", "admin"]);
  for (const bad of ["", "null", '"admin"', '{"admin":true}', "admin", undefined]) assert.deepEqual(parseRoles(bad), [], String(bad));
  assert.equal(serializeRoles(["admin", "lead", "admin"]), '["lead","admin"]');
});

test("a role change counts at once and ends the other sessions of that person", async () => {
  const lead = await signedInAs(t.p, ["admin"], "was-admin");
  const admin = await signedIn(t.p);
  assert.equal((await lead("GET", "/api/users")).status, 200);
  const id = (await lead("GET", "/api/auth/status")).body.user.id;
  assert.equal((await admin("PUT", `/api/users/${id}`, { roles: ["lead"] })).status, 200);
  assert.equal((await lead("GET", "/api/users")).status, 401);
});

test("a page that still shows somebody else gets nothing done in the name of who is in now", async () => {
  const jan = await signedInAs(t.p, [], "jan");
  const user = async (headers = {}) => (await jan("GET", "/api/auth/status", undefined, headers)).body.user;
  const { id } = await user();
  const from = (who: string | number) => ({ "x-rond-user": String(who) });
  const rename = (displayName: string, headers = {}) => jan("PUT", "/api/auth/profile", { displayName }, headers);
  for (const other of [id + 1, `${id}0`, "", "nobody"]) {
    const refusal = await rename("Somebody else", from(other));
    assert.deepEqual([refusal.status, refusal.body.error], [401, "other_person"], `from the page of ${JSON.stringify(other)}`);
    assert.equal((await jan("POST", "/api/auth/logout", {}, from(other))).status, 401);
  }
  assert.equal((await user(from(id + 1))).displayName, null, "nothing changed, and the page can always ask who is in");
  assert.equal((await rename("Jan", from(id))).status, 200);
  assert.equal((await rename("Jan J.")).status, 200, "not every program has a screen");
  assert.equal((await user()).displayName, "Jan J.");
});

test("a request that is still coming in when a role is taken away does nothing any more", async () => {
  const former = await signedInAs(t.p, ["admin"], "slow-admin");
  const admin = await signedIn(t.p);
  const { id } = (await former("GET", "/api/auth/status")).body.user;
  await t.p.server.listen({ port: 0, host: "127.0.0.1" });
  /** Sends a request without its last byte; the result sends that as well and gives the status. */
  const begin = async (method: string, path: string, body: string) => {
    const headers = { cookie: `${SESSION_COOKIE}=${former.cookies.get(SESSION_COOKIE)}`, "content-type": "application/json", "content-length": body.length };
    const req = request({ port: (t.p.server.server.address() as AddressInfo).port, host: "127.0.0.1", method, path, headers, agent: false });
    const arrived = once(t.p.server.server, "request");
    req.write(body.slice(0, -1));
    await arrived;
    await nextTurn(); // the first check is done
    return async () => {
      req.end(body.slice(-1));
      const [res] = (await once(req, "response")) as [IncomingMessage];
      res.resume();
      return res.statusCode;
    };
  };
  const roles = await begin("PUT", `/api/users/${id}`, JSON.stringify({ roles: ["admin"] }));
  const signIn = await begin("POST", "/api/auth/login", JSON.stringify({ username: "slow-admin", password: "0123456789ab" }));
  assert.equal((await admin("PUT", `/api/users/${id}`, { roles: [] })).status, 200);
  assert.deepEqual([await roles(), await signIn()], [401, 200], "signing in works with an old cookie as well");
  const { users } = (await admin("GET", "/api/users")).body as { users: { id: number; roles: string[] }[] };
  assert.deepEqual(users.find((u) => u.id === id)!.roles, []);
});

test("system info is short for everybody but admins", async () => {
  const customer = await signedInAs(t.p, [], "info-customer");
  assert.deepEqual(Object.keys((await customer("GET", "/api/system/info")).body).sort(), ["app", "channel", "version"]);
  const info = (await (await signedIn(t.p))("GET", "/api/system/info")).body;
  assert.equal(info.license, "MIT");
  assert.ok(info.hostname && info.node);
  assert.equal((await customer("GET", "/api/auth/status")).body.initialPasswordInUse, undefined);
});

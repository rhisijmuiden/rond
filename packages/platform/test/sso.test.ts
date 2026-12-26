/**
 * Microsoft Entra ID sign-in against a local mock OpenID provider (discovery, JWKS,
 * token endpoint with a signed id_token): login redirect, callback, account
 * creation and linking, who is refused, and the local-password fallback.
 */
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { SignJWT, exportJWK, generateKeyPair } from "jose";

const TENANT = "11111111-2222-3333-4444-555555555555";
const CLIENT = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const SECRET = "client-secret-value";

const root = mkdtempSync(join(tmpdir(), "rond-sso-"));
process.env.ROND_DATA_DIR = join(root, "data");
process.env.ROND_CONF_DIR = join(root, "conf");
process.env.ROND_DEFAULT_ADMIN = "admin:local-admin-pass";

const { createPlatform } = await import("../src/index.ts");
type Platform = Awaited<ReturnType<typeof createPlatform>>;

// --- mock identity provider --------------------------------------------------
const { privateKey, publicKey } = await generateKeyPair("RS256");
const jwk = { ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256", use: "sig" };
let idp: Server;
let issuer = "";
/** Claims for the next id_token; nonce is filled in from the authorize request. */
let next: Record<string, unknown> = {};
let nonce = "";

const readBody = (req: import("node:http").IncomingMessage) =>
  new Promise<URLSearchParams>((res) => {
    let d = "";
    req.on("data", (c) => (d += c));
    req.on("end", () => res(new URLSearchParams(d)));
  });

async function startIdp() {
  idp = createServer(async (req, res) => {
    const url = new URL(req.url!, issuer);
    const json = (code: number, body: unknown) => {
      res.writeHead(code, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (url.pathname === `/${TENANT}/v2.0/.well-known/openid-configuration`) {
      return json(200, {
        issuer,
        authorization_endpoint: `${issuer}/oauth2/v2.0/authorize`,
        token_endpoint: `${issuer}/oauth2/v2.0/token`,
        jwks_uri: `${issuer}/discovery/v2.0/keys`,
        response_types_supported: ["code"],
        id_token_signing_alg_values_supported: ["RS256"],
        subject_types_supported: ["pairwise"],
      });
    }
    if (url.pathname === `/${TENANT}/v2.0/discovery/v2.0/keys`) return json(200, { keys: [jwk] });
    if (url.pathname === `/${TENANT}/v2.0/oauth2/v2.0/token`) {
      const body = await readBody(req);
      if (body.get("client_id") !== CLIENT || body.get("client_secret") !== SECRET) return json(401, { error: "invalid_client", error_description: "AADSTS7000215: Invalid client secret provided." });
      if (body.get("grant_type") === "client_credentials") return json(200, { access_token: "app-token", token_type: "Bearer", expires_in: 3600 });
      if (body.get("code") !== "good-code" || !body.get("code_verifier")) return json(400, { error: "invalid_grant" });
      const idToken = await new SignJWT({ tid: TENANT, nonce, ...next })
        .setProtectedHeader({ alg: "RS256", kid: "k1" })
        .setIssuer(issuer)
        .setAudience(CLIENT)
        .setSubject(String(next.oid ?? "sub"))
        .setIssuedAt()
        .setExpirationTime("5m")
        .sign(privateKey);
      return json(200, { access_token: "user-token", token_type: "Bearer", expires_in: 3600, id_token: idToken });
    }
    json(404, { error: "not_found" });
  });
  await new Promise<void>((r) => idp.listen(0, "127.0.0.1", r));
  const port = (idp.address() as { port: number }).port;
  process.env.ROND_SSO_AUTHORITY = `http://127.0.0.1:${port}`;
  issuer = `http://127.0.0.1:${port}/${TENANT}/v2.0`;
}

// --- helpers --------------------------------------------------------------------
let p: Platform;
const inject = async (method: string, url: string, cookies: Record<string, string>, payload?: unknown, headers: Record<string, string> = {}) => {
  const res = await p.server.inject({
    method: method as "GET",
    url,
    payload: payload as object,
    headers: { ...headers, host: "rond.example.com", "x-forwarded-proto": "https", cookie: Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join("; ") },
  });
  const set = res.headers["set-cookie"];
  for (const c of set ? (Array.isArray(set) ? set : [set]) : []) {
    const [kv] = String(c).split(";");
    const i = kv!.indexOf("=");
    const v = kv!.slice(i + 1);
    if (v) cookies[kv!.slice(0, i)] = v;
    else delete cookies[kv!.slice(0, i)];
  }
  return res;
};
const admin: Record<string, string> = {};

/** Runs login -> provider -> callback for a browser with the given claims; returns its cookies and final redirect. */
async function signIn(claims: Record<string, unknown>, opts: { tamperState?: boolean; language?: string } = {}) {
  next = claims;
  const browser: Record<string, string> = {};
  const start = await inject("GET", "/api/auth/sso/login?returnTo=/tickets", browser);
  assert.equal(start.statusCode, 302);
  const auth = new URL(String(start.headers.location));
  assert.equal(auth.origin + auth.pathname, `${issuer}/oauth2/v2.0/authorize`);
  assert.equal(auth.searchParams.get("redirect_uri"), "https://rond.example.com/api/auth/sso/callback");
  assert.equal(auth.searchParams.get("code_challenge_method"), "S256");
  nonce = auth.searchParams.get("nonce")!;
  const state = opts.tamperState ? "forged" : auth.searchParams.get("state")!;
  const cb = await inject("GET", `/api/auth/sso/callback?code=good-code&state=${encodeURIComponent(state)}`, browser, undefined, opts.language ? { "accept-language": opts.language } : {});
  assert.equal(cb.statusCode, 302);
  return { browser, location: String(cb.headers.location) };
}
const status = async (c: Record<string, string>) => JSON.parse((await inject("GET", "/api/auth/status", c)).body);

const ssoSettings = (over: Record<string, unknown> = {}) => ({ enabled: true, tenantId: TENANT, clientId: CLIENT, clientSecret: SECRET, publicUrl: "https://rond.example.com/", allowedDomains: ["@Example.com", ""], ...over });
const saveSso = (over: Record<string, unknown> = {}) => inject("PUT", "/api/settings/sso", admin, ssoSettings(over));

test.before(async () => {
  await startIdp();
  p = await createPlatform({ app: { id: "ssotest", name: "SSO Test", defaultPort: 0 } });
  assert.equal((await inject("POST", "/api/auth/login", admin, { username: "admin", password: "local-admin-pass" })).statusCode, 200);
});
test.after(async () => {
  await p.server.close();
  idp.close();
  rmSync(root, { recursive: true, force: true });
});

test("sso: disabled by default, settings are admin-only and the secret is masked", async () => {
  assert.equal((await status({})).sso, null);
  const off = await inject("GET", "/api/auth/sso/login", {});
  assert.equal(off.headers.location, "/?sso_error=disabled");
  assert.equal((await saveSso({ tenantId: "common" })).statusCode, 400);
  // Turning it on needs everything, including the domains and the public address.
  for (const missing of [{ tenantId: "" }, { clientId: "" }, { clientSecret: "" }, { allowedDomains: [] }, { allowedDomains: [" "] }, { publicUrl: "" }]) {
    const r = await saveSso(missing);
    assert.deepEqual([r.statusCode, JSON.parse(r.body).error], [400, "sso_incomplete"], JSON.stringify(missing));
  }
  for (const bad of [{ publicUrl: "http://rond.example.com" }, { publicUrl: "https://example.com/rond" }, { publicUrl: "rond.example.com" }, { allowedDomains: ["example"] }, { allowedDomains: ["*.example.com"] }]) {
    const r = await saveSso(bad);
    assert.deepEqual([r.statusCode, JSON.parse(r.body).error], [400, "validation_failed"], JSON.stringify(bad));
  }
  assert.equal((await saveSso({ enabled: false, allowedDomains: [], publicUrl: "" })).statusCode, 200, "a half-filled form can be saved while it is off");
  const saved = await saveSso();
  assert.equal(saved.statusCode, 200);
  const body = JSON.parse(saved.body);
  assert.equal(body.clientSecret, "********");
  assert.deepEqual(body.allowedDomains, ["example.com"]);
  assert.equal(body.publicUrl, "https://rond.example.com");
  assert.equal(body.redirectUri, "https://rond.example.com/api/auth/sso/callback");
  const row = p.ctx.db.prepare("SELECT value FROM settings WHERE key = 'sso'").get() as { value: string };
  assert.ok(!row.value.includes(SECRET), "secret is encrypted at rest");
  // Saving the mask keeps the stored secret.
  assert.equal((await inject("PUT", "/api/settings/sso", admin, { ...body, buttonLabel: "Office 365" })).statusCode, 200);
  assert.deepEqual((await status({})).sso, { provider: "entra", label: "Office 365" });
});

test("sso: connection test checks the client secret", async () => {
  const ok = JSON.parse((await inject("POST", "/api/settings/sso/test", admin, {})).body);
  assert.equal(ok.ok, true, ok.error);
  assert.equal(ok.issuer, issuer);
  const bad = JSON.parse((await inject("POST", "/api/settings/sso/test", admin, { config: ssoSettings({ clientSecret: "wrong" }) })).body);
  assert.equal(bad.ok, false);
  assert.match(bad.error, /Invalid client secret/);
  const typo = await inject("POST", "/api/settings/sso/test", admin, { config: ssoSettings({ tenantId: "contoso" }) });
  assert.deepEqual([typo.statusCode, JSON.parse(typo.body).issues?.[0].message], [400, "tenant_id_guid"], "the same as when saving");
});

test("sso: first sign-in creates a customer, next sign-in reuses the account", async () => {
  const claims = { oid: "oid-jan", preferred_username: "Jan@Example.com", name: "Jan Jansen" };
  const first = await signIn(claims, { language: "nl-NL,nl;q=0.9,en;q=0.8" });
  assert.equal(first.location, "/tickets");
  const s = await status(first.browser);
  assert.equal(s.user.username, "jan@example.com");
  assert.equal(s.user.displayName, "Jan Jansen");
  assert.deepEqual(s.user.roles, []);
  assert.equal(s.user.language, "nl");
  assert.equal(s.user.authProvider, "entra");
  await signIn({ ...claims, name: "Jan\n J.", roles: ["admin", "Portal.Admin"] });
  const rows = p.ctx.db.prepare("SELECT roles, external_id, display_name AS name FROM users WHERE username = 'jan@example.com'").all() as Record<string, string>[];
  assert.deepEqual(rows.map((r) => ({ ...r })), [{ roles: "[]", external_id: `${TENANT}:oid-jan`, name: "Jan J." }], "roles in the token do nothing");
  assert.equal((await status((await signIn({ oid: "oid-lines", preferred_username: "lines@example.com", name: "Piet\r\nPiraat" })).browser)).user.displayName, "Piet Piraat");
  // A Microsoft account cannot sign in with a password, and cannot set one.
  assert.equal((await inject("POST", "/api/auth/login", {}, { username: "jan@example.com", password: "!" })).statusCode, 401);
  assert.equal((await inject("PUT", "/api/auth/password", first.browser, { current: "x", next: "something-long" })).statusCode, 400);
});

test("sso: the name and address of a Microsoft account come from there, only the language is up to them", async () => {
  const { browser } = await signIn({ oid: "oid-name", preferred_username: "name@example.com", name: "Noa" });
  const change = async (profile: object) => {
    const res = await inject("PUT", "/api/auth/profile", browser, profile);
    return [res.statusCode, JSON.parse(res.body).error];
  };
  for (const profile of [{ displayName: "Rondmakers" }, { email: "boss@example.com" }, { displayName: null, language: "nl" }, { email: null }]) assert.deepEqual(await change(profile), [400, "sso_account"], JSON.stringify(profile));
  const me = async () => {
    const { displayName, email, language } = (await status(browser)).user;
    return [displayName, email, language];
  };
  assert.deepEqual(await me(), ["Noa", "name@example.com", "en"]);
  assert.deepEqual(await change({ language: "nl" }), [200, undefined]);
  assert.deepEqual(await me(), ["Noa", "name@example.com", "nl"]);
});

test("sso: forged state is rejected", async () => {
  const r = await signIn({ oid: "oid-x", preferred_username: "x@example.com" }, { tamperState: true });
  assert.equal(r.location, "/tickets?sso_error=token_invalid");
  assert.equal((await status(r.browser)).user, null);
});

const refused = async (claims: Record<string, unknown>, code: string) => {
  const before = (p.ctx.db.prepare("SELECT COUNT(*) AS n FROM users").get() as { n: number }).n;
  const r = await signIn(claims);
  assert.equal(r.location, `/tickets?sso_error=${code}`, JSON.stringify(claims));
  assert.equal((await status(r.browser)).user, null);
  assert.equal((p.ctx.db.prepare("SELECT COUNT(*) AS n FROM users").get() as { n: number }).n, before, "no account is made");
};

test("sso: only sign-in names in an allowed domain get in, whatever the email claim says", async () => {
  await refused({ oid: "oid-ext", preferred_username: "ext@other.com" }, "domain_not_allowed");
  await refused({ oid: "oid-ext", preferred_username: "ext@other.com", email: "ext@example.com" }, "domain_not_allowed");
  await refused({ oid: "oid-ext", upn: "ext@other.com", email: "ext@example.com" }, "domain_not_allowed");
  for (const trick of ["ext@example.com.other.com", "ext@sub.example.com", "ext@other.com@example.com", "example.com", "ext@notexample.com"])
    await refused({ oid: "oid-ext", preferred_username: trick }, "domain_not_allowed");
  await refused({ oid: "oid-ext", email: "ext@example.com" }, "missing_claims");
  // The upn is used when there is no preferred_username.
  const kees = await signIn({ oid: "oid-kees", upn: "kees@example.com", email: "kees@other.com" });
  assert.equal((await status(kees.browser)).user.username, "kees@example.com");
});

test("sso: guests of the tenant are refused", async () => {
  await refused({ oid: "oid-guest", preferred_username: "jan_other.com#EXT#@example.com" }, "guest_not_allowed");
  await refused({ oid: "oid-guest", preferred_username: "guest@example.com", upn: "guest_example.com#ext#@tenant.example.com" }, "guest_not_allowed");
  // A guest whose own address happens to be in the domain (a private Microsoft account, for example).
  await refused({ oid: "oid-guest", preferred_username: "guest@example.com", idp: "live.com" }, "guest_not_allowed");
  await refused({ oid: "oid-guest", preferred_username: "guest@example.com", acct: 1 }, "guest_not_allowed");
  const member = await signIn({ oid: "oid-member", preferred_username: "member@example.com", idp: `https://sts.windows.net/${TENANT}/`, acct: 0 });
  assert.equal(member.location, "/tickets");
});

test("sso: a token of another tenant is refused", async () => {
  await refused({ oid: "oid-other", tid: "99999999-2222-3333-4444-555555555555", preferred_username: "x@example.com" }, "token_invalid");
});

test("sso: an address an admin added keeps its roles and is linked once", async () => {
  const outside = await inject("POST", "/api/users", admin, { username: "piet@other.com", authProvider: "entra", roles: ["admin"] });
  assert.deepEqual([outside.statusCode, JSON.parse(outside.body).error], [400, "domain_not_allowed"]);
  const created = await inject("POST", "/api/users", admin, { username: "Piet.O'Brien+1@Example.com", authProvider: "entra", roles: ["lead", "fixer"], language: "nl" });
  assert.equal(created.statusCode, 200, created.body);
  assert.equal(JSON.parse(created.body).linked, false);
  const piet = await signIn({ oid: "oid-piet", preferred_username: "piet.o'brien+1@example.com" });
  const user = (await status(piet.browser)).user;
  assert.deepEqual([user.roles, user.language], [["fixer", "lead"], "nl"]);
  const users = JSON.parse((await inject("GET", "/api/users", admin)).body).users as { username: string; linked: boolean; lastSeenAt: string | null }[];
  const row = users.find((u) => u.username === "piet.o'brien+1@example.com")!;
  assert.equal(row.linked, true);
  assert.ok(row.lastSeenAt);
  // Someone who gets the same address later is another person.
  await refused({ oid: "oid-somebody-else", preferred_username: "piet.o'brien+1@example.com" }, "account_conflict");
  // A local account with the same name is never taken over.
  await inject("POST", "/api/users", admin, { username: "local@example.com", password: "a-long-password", roles: ["admin"] });
  await refused({ oid: "oid-local", preferred_username: "local@example.com" }, "account_conflict");
});

test("sso: a changed domain list also counts for people who already have an account", async () => {
  await saveSso({ allowedDomains: ["example.org"] });
  assert.equal((await signIn({ oid: "oid-jan", preferred_username: "jan@example.com" })).location, "/tickets?sso_error=domain_not_allowed");
  // The local administrator keeps working as a fallback.
  assert.equal((await inject("POST", "/api/auth/login", {}, { username: "admin", password: "local-admin-pass" })).statusCode, 200);
});

test("sso: returnTo stays on this site", async () => {
  const { safeReturnTo } = await import("../src/sso.ts");
  for (const ok of ["/", "/tickets/12?tab=a#b"]) assert.equal(safeReturnTo(ok), ok);
  for (const bad of ["//evil.example", "/\\evil.example", "/\t/evil.example", "/\n/evil.example", "https://evil.example", "evil", "", undefined, ["/a"]]) assert.equal(safeReturnTo(bad), "/", String(bad));
});

test("sso: whoever does not get in is back at the page that was wanted, for another try", async () => {
  const browser: Record<string, string> = {};
  const back = async (query: string) => String((await inject("GET", `/api/auth/sso/callback?${query}`, browser)).headers.location);
  await inject("GET", `/api/auth/sso/login?returnTo=${encodeURIComponent("/tickets/12?who=4#last")}`, browser);
  assert.equal(await back("error=access_denied"), "/tickets/12?who=4&sso_error=access_denied");
  assert.deepEqual(browser, {}, "the cookie is gone");
  assert.equal(await back("error=server_error"), "/?sso_error=provider_error", "and with it the page");
});

test("sso: an expired client secret is for an admin to solve, trying again does not help", async () => {
  assert.equal((await saveSso({ clientSecret: "expired", allowedDomains: ["example.org"] })).statusCode, 200);
  assert.equal((await signIn({ oid: "oid-jan", preferred_username: "jan@example.org" })).location, "/tickets?sso_error=provider_error");
  assert.equal((await saveSso()).statusCode, 200);
});

test("sso: a flow cookie that was not made here does not count", async () => {
  const flow = { state: "s", nonce: "n", verifier: "v".repeat(43), returnTo: "https://evil.example.com/", redirectUri: "https://rond.example.com/api/auth/sso/callback", exp: Date.now() + 60_000 };
  next = { oid: "oid-jan", preferred_username: "jan@example.com" };
  nonce = "n";
  const cb = await inject("GET", "/api/auth/sso/callback?code=good-code&state=s", { "__Host-rond_sso_flow": encodeURIComponent(JSON.stringify(flow)) });
  assert.equal(cb.headers.location, "/?sso_error=flow_expired");
});

test("sso: an administrator who can sign in stays, whichever goes first: the last password or Microsoft", async () => {
  await inject("POST", "/api/users", admin, { username: "boss@example.com", authProvider: "entra", roles: ["admin"] });
  const { browser: boss } = await signIn({ oid: "oid-boss", preferred_username: "boss@example.com" });
  const users = async () => JSON.parse((await inject("GET", "/api/users", boss)).body).users as { id: number; roles: string[]; authProvider: string }[];
  const remove = async (id: number) => (await inject("DELETE", `/api/users/${id}`, boss)).body;
  for (const u of await users()) if (u.authProvider === "local" && u.roles.includes("admin")) assert.equal(await remove(u.id), '{"ok":true}');
  const off = await inject("PUT", "/api/settings/sso", boss, ssoSettings({ enabled: false }));
  assert.deepEqual([off.statusCode, JSON.parse(off.body).error], [400, "last_admin"]);
  assert.ok((await status({})).sso, "still on");

  const spare = JSON.parse((await inject("POST", "/api/users", boss, { username: "spare", password: "0123456789ab", roles: ["admin"] })).body);
  assert.equal((await inject("PUT", "/api/settings/sso", boss, ssoSettings({ enabled: false }))).statusCode, 200);
  assert.equal(JSON.parse(await remove(spare.id)).error, "last_admin");
});

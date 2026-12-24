import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createPlatform, type Platform } from "@rond/platform";
import { APP, MIGRATIONS, greetingName, registerApp } from "../server/app.ts";

const root = mkdtempSync(join(tmpdir(), "rond-app-"));
process.env.ROND_DATA_DIR = join(root, "data");
process.env.ROND_CONF_DIR = join(root, "conf");
process.env.ROND_DEFAULT_ADMIN = "admin:correct horse battery";
process.env.ROND_VERSION = "1.2.3";

let p: Platform;
test.before(async () => {
  p = await createPlatform({ app: APP, migrations: MIGRATIONS, register: registerApp });
});
test.after(async () => {
  await p.server.close();
  rmSync(root, { recursive: true, force: true });
});

test("home needs a session and greets with the first name", async () => {
  const home = (cookie = "") => p.server.inject({ method: "GET", url: "/api/home", headers: { cookie } });
  assert.equal((await home()).statusCode, 401);

  const login = await p.server.inject({ method: "POST", url: "/api/auth/login", payload: { username: "admin", password: "correct horse battery" } });
  const cookie = String(login.headers["set-cookie"]).split(";")[0]!;
  assert.deepEqual((await home(cookie)).json(), { greetingName: "admin", roles: ["admin"], version: "1.2.3" });
  await p.server.inject({ method: "PUT", url: "/api/auth/profile", headers: { cookie }, payload: { displayName: "Jan Jansen" } });
  assert.equal((await home(cookie)).json().greetingName, "Jan");
});

test("greetingName", () => {
  const name = (displayName: string | null, username = "jan@example.com") => greetingName({ displayName, username });
  assert.equal(name("Jansen, Jan"), "Jan");
  assert.equal(name("  Jan  de Boer "), "Jan");
  assert.equal(name(null), "jan");
  assert.equal(name("  "), "jan");
});

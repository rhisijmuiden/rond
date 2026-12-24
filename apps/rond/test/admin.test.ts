/** `rond-admin` starts the same server file with "admin" in front; it must run the command and not a second server. */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createPlatform } from "@rond/platform";
import { APP, MIGRATIONS, registerApp } from "../server/app.ts";

test("reset-password works next to the running server", async () => {
  const root = mkdtempSync(join(tmpdir(), "rond-admin-"));
  Object.assign(process.env, { ROND_DATA_DIR: join(root, "data"), ROND_CONF_DIR: join(root, "conf"), ROND_DEFAULT_ADMIN: "" });
  const p = await createPlatform({ app: APP, migrations: MIGRATIONS, register: registerApp });
  const main = fileURLToPath(new URL("../server/main.ts", import.meta.url));
  const run = (...args: string[]) =>
    new Promise<{ code: number; out: string }>((resolve) =>
      execFile(process.execPath, ["--import", "tsx", main, "admin", ...args], { timeout: 30_000 }, (err, stdout) => resolve({ code: Number(err?.code ?? 0), out: stdout })),
    );
  try {
    const { code, out } = await run("reset-password");
    assert.equal(code, 0);
    const password = /^ {2}(\S+)$/m.exec(out)![1];
    const login = await p.server.inject({ method: "POST", url: "/api/auth/login", payload: { username: "admin", password } });
    assert.equal(login.statusCode, 200);

    const none = await run();
    assert.equal(none.code, 1);
    assert.match(none.out, /Usage: rond-admin reset-password/);
  } finally {
    await p.server.close();
    rmSync(root, { recursive: true, force: true });
  }
});

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPlatform, type Platform, type PlatformOptions } from "../src/index.ts";

export const ADMIN = { username: "admin", password: "correct horse battery" };

type Env = Record<string, string | undefined>;
export interface TestPlatform {
  p: Platform;
  root: string;
  stop: () => Promise<void>;
}

/** A platform with its own data and conf folder. `env` is only set while it starts. */
export async function startTestPlatform(opts: { env?: Env; root?: string } & Partial<PlatformOptions> = {}): Promise<TestPlatform> {
  const { env, root = mkdtempSync(join(tmpdir(), "rond-test-")), ...rest } = opts;
  const wanted: Env = { ROND_DATA_DIR: join(root, "data"), ROND_CONF_DIR: join(root, "conf"), ROND_DEFAULT_ADMIN: `${ADMIN.username}:${ADMIN.password}`, ...env };
  const saved: Env = Object.fromEntries(Object.keys(wanted).map((k) => [k, process.env[k]]));
  const apply = (e: Env) => {
    for (const [k, v] of Object.entries(e)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  };
  apply(wanted);
  try {
    const p = await createPlatform({ app: { id: "testapp", name: "Test App", defaultPort: 0 }, ...rest });
    return {
      p,
      root,
      stop: async () => {
        await p.server.close();
        rmSync(root, { recursive: true, force: true });
      },
    };
  } finally {
    apply(saved);
  }
}

/** Something that keeps cookies, like a browser. */
export function browser(p: Platform, defaults: { headers?: Record<string, string>; remoteAddress?: string } = {}) {
  const cookies = new Map<string, string>();
  const call = async (method: string, url: string, payload?: unknown, headers: Record<string, string> = {}) => {
    const cookie = [...cookies].map(([k, v]) => `${k}=${v}`).join("; ");
    const res = await p.server.inject({
      method: method as "GET",
      url,
      payload: payload as object,
      remoteAddress: defaults.remoteAddress,
      headers: { ...defaults.headers, ...headers, ...(cookie ? { cookie } : {}) },
    });
    for (const c of [res.headers["set-cookie"] ?? []].flat()) {
      const [kv] = c.split(";");
      const i = kv!.indexOf("=");
      if (kv!.slice(i + 1)) cookies.set(kv!.slice(0, i), kv!.slice(i + 1));
      else cookies.delete(kv!.slice(0, i));
    }
    const json = String(res.headers["content-type"] ?? "").includes("json");
    return { status: res.statusCode, headers: res.headers, body: json ? JSON.parse(res.body) : res.body };
  };
  return Object.assign(call, { cookies });
}

export async function signedIn(p: Platform, who = ADMIN) {
  const b = browser(p);
  const res = await b("POST", "/api/auth/login", who);
  if (res.status !== 200) throw new Error(`sign-in as ${who.username} failed: ${res.status}`);
  return b;
}

/** Creates a local account and signs in with it. */
export async function signedInAs(p: Platform, roles: string[], username = `user-${roles.join("-") || "customer"}`) {
  const admin = await signedIn(p);
  const who = { username, password: "0123456789ab" };
  const res = await admin("POST", "/api/users", { ...who, authProvider: "local", roles });
  if (res.status !== 200) throw new Error(`creating ${username} failed: ${res.status}`);
  return signedIn(p, who);
}

/** Every registered route, read from Fastify's route tree, so a new route cannot be forgotten in the access test. */
export function allRoutes(p: Platform): { method: string; url: string }[] {
  const out: { method: string; url: string }[] = [];
  const prefix: string[] = [];
  for (const line of p.server.printRoutes({ commonPrefix: false }).split("\n")) {
    const m = /^((?:[│ ] {3})*)[├└]── (.*?) \(([A-Z, ]+)\)$/.exec(line);
    if (!m) continue;
    const depth = m[1]!.length / 4;
    prefix.length = depth;
    prefix.push(m[2]!);
    for (const method of m[3]!.split(", ")) out.push({ method, url: prefix.join("") });
  }
  return out;
}

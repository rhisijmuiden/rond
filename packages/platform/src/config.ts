import { mkdirSync } from "node:fs";
import { hostname } from "node:os";
import { join, resolve } from "node:path";
import { validRepository } from "./releases.js";

export interface AppIdentity {
  /** Short machine id, e.g. "rond". Used for paths, unit names and package names. */
  id: string;
  /** Human readable name, e.g. "Rond". */
  name: string;
  defaultPort: number;
}

export interface RuntimeConfig {
  app: AppIdentity;
  version: string;
  /** True when running from the installed .deb package (enables self-update). */
  packaged: boolean;
  dataDir: string;
  confDir: string;
  hostname: string;
  port: number;
  host: string;
  /** GitHub repository ("owner/name") updates come from; only set through the environment. */
  updateRepository: string;
  /** Reverse proxies whose X-Forwarded-* headers are believed (Fastify's trustProxy). */
  trustProxy: string | false;
  /** Zone for moments people pick, such as the backup schedule. */
  timeZone: string;
}

declare const __ROND_VERSION__: string | undefined;

export function resolveVersion(): string {
  if (typeof __ROND_VERSION__ === "string") return __ROND_VERSION__;
  return process.env.ROND_VERSION ?? "0.0.0-dev";
}

const DEFAULT_REPOSITORY = "rhisijmuiden/rond";
const DEFAULT_TIME_ZONE = "Europe/Amsterdam";

function updateRepository(): string {
  const v = process.env.ROND_UPDATE_REPOSITORY?.trim() || DEFAULT_REPOSITORY;
  if (!validRepository(v)) throw new Error(`ROND_UPDATE_REPOSITORY must look like owner/name, not "${v}"`);
  return v;
}

/**
 * ROND_TRUST_PROXY: addresses or ranges (comma separated) or "off". The default believes proxies on
 * this machine and in private networks only, so a visitor from the internet cannot fake an address or https.
 */
export function parseTrustProxy(value = process.env.ROND_TRUST_PROXY): string | false {
  const v = value?.trim() || "loopback, linklocal, uniquelocal";
  return v === "off" ? false : v;
}

/** TZ (e.g. "Europe/Brussels"). The clock of a server is often UTC, which is not what people mean by "at 3 in the night". */
export function parseTimeZone(value = process.env.TZ): string {
  try {
    return new Intl.DateTimeFormat("en", { timeZone: value?.trim() || DEFAULT_TIME_ZONE }).resolvedOptions().timeZone;
  } catch {
    return DEFAULT_TIME_ZONE; // other notations of TZ, like ":/etc/localtime"
  }
}

export function loadRuntimeConfig(app: AppIdentity): RuntimeConfig {
  const packaged = process.env.ROND_PACKAGED === "1";
  const devRoot = resolve(process.cwd(), ".data", app.id);
  const dataDir = process.env.ROND_DATA_DIR ?? (packaged ? `/var/lib/${app.id}` : join(devRoot, "data"));
  // Packaged: not in /etc. That folder belongs to root, so the service cannot change its own environment file.
  const confDir = process.env.ROND_CONF_DIR ?? (packaged ? `/var/lib/${app.id}/conf` : join(devRoot, "conf"));
  mkdirSync(dataDir, { recursive: true, mode: 0o750 });
  mkdirSync(confDir, { recursive: true, mode: 0o700 }); // secret key and first password
  return {
    app,
    version: resolveVersion(),
    packaged,
    dataDir,
    confDir,
    hostname: hostname(),
    port: Number(process.env.ROND_PORT ?? app.defaultPort),
    host: process.env.ROND_HOST ?? "0.0.0.0",
    updateRepository: updateRepository(),
    trustProxy: parseTrustProxy(),
    // Looked up when it is asked for: loading the zone data would add 10% to every start.
    get timeZone() {
      return parseTimeZone();
    },
  };
}

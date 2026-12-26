import cookie from "@fastify/cookie";
import fastifyStatic from "@fastify/static";
import Fastify, { type FastifyInstance } from "fastify";
import { existsSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { ZodError } from "zod";
import { registerAuth } from "./auth.js";
import { BackupEngine, applyPendingRestore, type BackupSources } from "./backup/engine.js";
import { BackupScheduler, registerBackup } from "./backup/routes.js";
import { loadRuntimeConfig, type AppIdentity } from "./config.js";
import { HttpError, isUnder, type PlatformContext } from "./context.js";
import { SecretBox } from "./crypto.js";
import { Settings, migrate, openDb } from "./db.js";
import { registerHeaders } from "./headers.js";
import { ensureFirstAdmin } from "./initial-password.js";
import { GraphMail } from "./mail-graph.js";
import { MailService, registerMail } from "./mail.js";
import { hasRole } from "./roles.js";
import { SsoService } from "./sso.js";
import { UpdateService, registerUpdate } from "./update.js";
import { registerUsers } from "./users.js";

export interface PlatformOptions {
  app: AppIdentity;
  /** Directory with the built web UI (index.html). */
  webDir?: string;
  /** App-specific migrations (scope = app id). */
  migrations?: string[];
  /** Extra directories to include in backups. */
  backupSources?: (ctx: PlatformContext) => BackupSources;
  /** Register app-specific routes. */
  register?: (app: FastifyInstance, platform: Platform) => Promise<void> | void;
}

export interface Platform {
  ctx: PlatformContext;
  mail: MailService;
  backup: BackupEngine;
  updates: UpdateService;
  sso: SsoService;
  server: FastifyInstance;
  /**
   * `callback` runs when someone gets other roles or is deleted, in the same transaction, so it cannot be async.
   * Somebody who is being deleted has no roles any more at that moment.
   */
  onPeopleChanged(callback: () => void): void;
  /** The address people use, such as https://rond.example.com, or null when nobody filled it in (Microsoft sign-in). */
  publicUrl(): string | null;
}

/** Longer than anything that is worth waiting for. A request that hangs must not keep Rond down after a restore or an update. */
const STOP_WITHIN_MS = 10_000;

/** Ends the process as soon as everything that is busy has finished, and otherwise after ten seconds. */
export function stopServer(server: FastifyInstance) {
  setTimeout(() => process.exit(0), STOP_WITHIN_MS).unref();
  void server.close().finally(() => process.exit(0));
}

export async function createPlatform(opts: PlatformOptions): Promise<Platform> {
  const config = loadRuntimeConfig(opts.app);
  applyPendingRestore(config.dataDir, config.confDir);

  const db = openDb(config.dataDir);
  migrate(db);
  if (opts.migrations) migrate(db, opts.migrations, opts.app.id);

  const server = Fastify({
    logger: {
      level: process.env.ROND_LOG_LEVEL ?? "info",
      // Without the query string: Microsoft puts a sign-in code in it.
      serializers: { req: (req) => ({ method: req.method, url: req.url.split("?")[0], host: req.host, remoteAddress: req.ip }) },
    },
    trustProxy: config.trustProxy,
    // JSON is parsed in one go, and meanwhile nobody gets an answer. Pages send a few kilobytes; for pictures this does not count.
    bodyLimit: 256 * 1024,
    // For receiving a request, not for answering it. Without this, slow senders keep connections open forever.
    requestTimeout: 5 * 60_000,
  });
  const ctx: PlatformContext = { config, db, settings: new Settings(db), secrets: new SecretBox(config.confDir), log: server.log, backupPaths: [] };

  server.setErrorHandler((err, req, reply) => {
    if (err instanceof ZodError) return reply.status(400).send({ error: "validation_failed", issues: err.issues });
    if (err instanceof HttpError) return reply.status(err.statusCode).send({ error: err.code, message: err.message });
    const status = (err as { statusCode?: number }).statusCode ?? 500;
    if (status >= 500) server.log.error(err);
    // Unexpected errors can name files or tables: only administrators get the text (it is in the log as well).
    const message = status < 500 || hasRole(req.user, "admin") ? (err as Error).message : undefined;
    return reply.status(status).send({ error: "error", message });
  });

  registerHeaders(server, config.version);
  await server.register(cookie);
  await ensureFirstAdmin(ctx);
  const sso = new SsoService(ctx);
  registerAuth(server, ctx, sso);
  // What comes along to an address that does not exist is not worth reading, and anyone can send it.
  server.addHook("onRequest", async (req) => {
    if (req.is404 && req.method !== "GET" && req.method !== "HEAD") throw new HttpError(404, "not_found");
  });
  const peopleChanged: (() => void)[] = [];
  registerUsers(server, ctx, sso, () => peopleChanged.forEach((callback) => callback()));

  const mail = new MailService(ctx, new GraphMail(sso));
  registerMail(server, ctx, mail);
  sso.onSave = () => mail.onRepaired?.(); // mail can go through the same app

  const backup = new BackupEngine(ctx, () => opts.backupSources?.(ctx) ?? {});
  const scheduler = new BackupScheduler(ctx, backup, mail);
  scheduler.reload();
  const restart = () => {
    server.log.warn("restarting to apply restore");
    stopServer(server);
  };
  registerBackup(server, ctx, backup, scheduler, restart);

  const updates = new UpdateService(ctx);
  registerUpdate(server, ctx, updates);

  const platform: Platform = {
    ctx,
    mail,
    backup,
    updates,
    sso,
    server,
    onPeopleChanged: (callback) => void peopleChanged.push(callback),
    publicUrl: () => sso.getConfig().publicUrl || null,
  };
  await opts.register?.(server, platform);

  const webDir = opts.webDir && existsSync(opts.webDir) ? resolve(opts.webDir) : null;
  if (webDir) {
    const hashed = join(webDir, "assets") + sep; // Vite puts a hash of the content in these names
    await server.register(fastifyStatic, {
      root: webDir,
      wildcard: false,
      preCompressed: true, // .br and .gz made by the build (apps/rond/vite.config.ts)
      globIgnore: ["**/*.{br,gz}"],
      cacheControl: false,
      setHeaders: (reply, path) => reply.header("Cache-Control", path.startsWith(hashed) ? "public, max-age=31536000, immutable" : "no-cache"),
    });
  }
  server.setNotFoundHandler((req, reply) => {
    const isPage = (req.method === "GET" || req.method === "HEAD") && !isUnder(req, "/api/") && !isUnder(req, "/assets/");
    if (!webDir || !isPage) return reply.status(404).send({ error: "not_found" });
    return reply.sendFile("index.html"); // the web app has its own routes
  });

  return platform;
}

export async function startPlatform(opts: PlatformOptions) {
  const p = await createPlatform(opts);
  await p.server.listen({ port: p.ctx.config.port, host: p.ctx.config.host });
  for (const sig of ["SIGINT", "SIGTERM"] as const) process.once(sig, () => stopServer(p.server));
  return p;
}

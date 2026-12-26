import { randomUUID } from "node:crypto";
import { cpSync, createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, statfsSync, symlinkSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { createGzip } from "node:zlib";
import type { ReadEntry } from "tar";
import * as z from "zod";
import { HttpError, type PlatformContext } from "../context.js";
import { dbFile, openDb, type Db } from "../db.js";
import { INITIAL_PASSWORD_FILE } from "../initial-password.js";
import { compareVersions } from "../semver.js";
import { diffManifest, scanTree, type Manifest } from "./manifest.js";
import { createTarget, SECRET_KEYS, type BackupTarget, type Protocol } from "./targets/index.js";

export type BackupKind = "full" | "incremental";

/** Metadata stored next to every archive on the remote (`<archive>.json`), so a fresh install can restore without a local database. */
export interface BackupMeta {
  format: 1;
  id: string;
  kind: BackupKind;
  parentId: string | null;
  baseId: string;
  app: string;
  host: string;
  version: string;
  createdAt: string;
  archive: string;
  fileCount: number;
  deleted: string[];
  /** Complete file set after this backup; used to remove stale files on restore. */
  manifest: Manifest;
}

/** What `listRemote` reads of it. Anyone who can write to the location can make one. */
const metaSchema = z.object({
  format: z.literal(1),
  id: z.string(),
  kind: z.enum(["full", "incremental"]),
  parentId: z.string().nullable(),
  baseId: z.string(),
  app: z.string(),
  host: z.string(),
  version: z.string(),
  createdAt: z.iso.datetime(),
  archive: z.string(),
  fileCount: z.number(),
  deleted: z.array(z.string()),
});

export interface BackupTargetRow {
  id: number;
  name: string;
  protocol: Protocol;
  config: Record<string, unknown>;
  enabled: boolean;
}

/** Extra directories to back up: label -> absolute path. "db" and "conf" are reserved. */
export type BackupSources = Record<string, string>;

const PENDING = "restore-pending.json";

/** Enough for 200,000 files. Anyone who can write to the location can make a larger one, and it is read as a whole. */
const MAX_DESCRIPTION = 64 * 1024 * 1024;

/** The end of the name that `backUp` gives an archive or its description, while the upload is not complete. */
const HALF = /^\d{8}T\d{6}Z_(full|incr)_[\da-f]{8}\.tar\.gz(\.json)?\.part$/;

export class BackupEngine {
  private running = false;
  /** A restore is ready and waits for the restart. */
  private restored = false;
  /** Why the last restore since the start failed. Whoever asked for it may have missed the answer: a proxy does not wait forever. */
  restoreError: { error: string; message: string } | null = null;
  constructor(private ctx: PlatformContext, private sources: () => BackupSources) {}

  get isRunning() {
    return this.running || this.restored;
  }

  /** One backup or restore at a time. */
  private async exclusive<T>(fn: () => Promise<T>): Promise<T> {
    if (this.isRunning) throw new HttpError(409, "backup_running", "A backup or restore is already running");
    this.running = true;
    try {
      return await fn();
    } finally {
      this.running = false;
    }
  }

  /** Clears up after a stop halfway a backup or restore: the run would stay "running" and the files can be large. Call on start. */
  recover() {
    this.ctx.db
      .prepare("UPDATE backup_runs SET status = 'failed', error = 'Interrupted by a restart', finished_at = ? WHERE status = 'running'")
      .run(new Date().toISOString());
    for (const name of readdirSync(this.ctx.config.dataDir))
      if (/^(\.(backup|catalog)-|restore$)/.test(name)) rmSync(join(this.ctx.config.dataDir, name), { recursive: true, force: true });
  }

  // ---- targets -----------------------------------------------------------

  listTargets(): BackupTargetRow[] {
    return (this.ctx.db.prepare("SELECT id, name, protocol, config, enabled FROM backup_targets ORDER BY id").all() as Record<string, unknown>[]).map(
      (r) => ({
        id: Number(r.id),
        name: String(r.name),
        protocol: r.protocol as Protocol,
        config: this.decryptConfig(JSON.parse(String(r.config))),
        enabled: Boolean(r.enabled),
      }),
    );
  }

  getTarget(id: number) {
    const t = this.listTargets().find((x) => x.id === id);
    if (!t) throw new HttpError(404, "not_found", `Backup location ${id} does not exist`);
    return t;
  }

  saveTarget(input: { id?: number; name: string; protocol: Protocol; config: Record<string, unknown>; enabled: boolean }) {
    createTarget(input.protocol, input.config); // validates
    const cfg = this.encryptConfig(input.config);
    if (input.id) {
      this.ctx.db
        .prepare("UPDATE backup_targets SET name = ?, protocol = ?, config = ?, enabled = ? WHERE id = ?")
        .run(input.name, input.protocol, JSON.stringify(cfg), input.enabled ? 1 : 0, input.id);
      // It can be another place now, without the full backup that an incremental one builds on.
      this.dropManifests(input.id);
      return input.id;
    }
    const r = this.ctx.db
      .prepare("INSERT INTO backup_targets (name, protocol, config, enabled) VALUES (?, ?, ?, ?)")
      .run(input.name, input.protocol, JSON.stringify(cfg), input.enabled ? 1 : 0);
    return Number(r.lastInsertRowid);
  }

  deleteTarget(id: number) {
    this.dropManifests(id);
    this.ctx.db.prepare("DELETE FROM backup_targets WHERE id = ?").run(id);
  }

  /** Without a manifest there is nothing to compare with, so the next backup of this target is a full one. */
  private dropManifests(targetId: number, exceptRun = "") {
    this.ctx.db.prepare("UPDATE backup_runs SET manifest = NULL WHERE target_id = ? AND id != ? AND manifest IS NOT NULL").run(targetId, exceptRun);
  }

  private encryptConfig(cfg: Record<string, unknown>) {
    const out = { ...cfg };
    for (const k of SECRET_KEYS) if (typeof out[k] === "string" && out[k]) out[k] = this.ctx.secrets.encrypt(out[k] as string);
    return out;
  }
  private decryptConfig(cfg: Record<string, unknown>) {
    const out = { ...cfg };
    for (const k of SECRET_KEYS) if (typeof out[k] === "string" && out[k]) out[k] = this.ctx.secrets.decrypt(out[k] as string);
    return out;
  }

  /** Merges changed settings into a stored target (used for rotated OneDrive refresh tokens). */
  updateTargetConfig(id: number, patch: Record<string, unknown>) {
    const row = this.ctx.db.prepare("SELECT config FROM backup_targets WHERE id = ?").get(id) as { config: string } | undefined;
    if (!row) return;
    const cfg = { ...this.decryptConfig(JSON.parse(row.config)), ...patch };
    this.ctx.db.prepare("UPDATE backup_targets SET config = ? WHERE id = ?").run(JSON.stringify(this.encryptConfig(cfg)), id);
  }

  target(row: BackupTargetRow): BackupTarget {
    return createTarget(row.protocol, row.config, { saveConfig: (patch) => this.updateTargetConfig(row.id, patch) });
  }

  // ---- backup ------------------------------------------------------------

  /** What an incremental backup builds on. Nothing when a file of it is gone from the location: then nobody could restore it. */
  private lastSuccessful(targetId: number, there: string[] | null) {
    const last = this.ctx.db
      .prepare("SELECT id, base_id, manifest FROM backup_runs WHERE target_id = ? AND status = 'success' AND manifest IS NOT NULL ORDER BY started_at DESC LIMIT 1")
      .get(targetId) as { id: string; base_id: string; manifest: string } | undefined;
    if (!last || !there) return last;
    const chain = this.ctx.db
      .prepare("SELECT remote_name AS name FROM backup_runs WHERE target_id = ? AND base_id = ? AND status = 'success'")
      .all(targetId, last.base_id) as { name: string }[];
    const gone = chain.flatMap(({ name }) => [name, `${name}.json`]).filter((name) => !there.includes(name));
    if (gone.length === 0) return last;
    this.ctx.log.warn({ gone }, "files are gone from the backup location, so this backup is a full one");
    return undefined;
  }

  /** What the names of our own archives begin with. Another installation can use the same folder. */
  private get prefix() {
    return `${this.ctx.config.app.id}_${this.ctx.config.hostname}_`;
  }

  /**
   * The names of the files at the location, or null when it gives no list. Clears up what a stop halfway an upload left
   * there: only one backup runs at a time, so nobody is still busy with it.
   */
  private async tidy(target: BackupTarget): Promise<string[] | null> {
    let names: string[];
    try {
      names = (await target.list()).map((f) => f.name);
    } catch (err) {
      this.ctx.log.warn({ err }, "the backup location gives no list");
      return null;
    }
    for (const name of names) {
      if (!name.startsWith(this.prefix) || !HALF.test(name.slice(this.prefix.length))) continue;
      try {
        await target.remove(name);
        this.ctx.log.info({ name }, "half a backup removed");
      } catch (err) {
        this.ctx.log.warn({ err, name }, "half a backup could not be removed");
      }
    }
    return names;
  }

  run(targetId: number, requested: BackupKind) {
    return this.exclusive(() => this.backUp(targetId, requested));
  }

  private async backUp(targetId: number, requested: BackupKind): Promise<{ id: string; kind: BackupKind; remoteName: string }> {
    const row = this.getTarget(targetId);
    const id = randomUUID();
    const startedAt = new Date();
    // Before anything that takes time, so the page shows it at once. The kind can still change.
    this.ctx.db
      .prepare("INSERT INTO backup_runs (id, target_id, kind, status, started_at) VALUES (?, ?, ?, 'running', ?)")
      .run(id, targetId, requested, startedAt.toISOString());

    let work: string | undefined;
    try {
      const target = this.target(row);
      const there = await this.tidy(target);
      const prev = requested === "incremental" ? this.lastSuccessful(targetId, there) : undefined;
      const kind: BackupKind = prev ? "incremental" : "full";
      const parentId = prev?.id ?? null;
      const baseId = prev?.base_id ?? id;
      this.ctx.db.prepare("UPDATE backup_runs SET kind = ?, parent_id = ?, base_id = ? WHERE id = ?").run(kind, parentId, baseId, id);

      work = await mkdtemp(join(this.ctx.config.dataDir, ".backup-"));
      // 1. Snapshot of the database. One synchronous statement on our own connection, so nothing is written in between.
      const dbDir = join(work, "db");
      mkdirSync(dbDir);
      this.ctx.db.exec(`VACUUM INTO '${dbFile(dbDir).replace(/'/g, "''")}'`);

      // 2. Build the manifest over db snapshot + conf + app sources.
      const prevManifest: Manifest = prev ? JSON.parse(prev.manifest) : {};
      const manifest: Manifest = {
        ...(await scanTree(dbDir, "db")),
        // The first administrator's password file belongs to this installation only.
        ...(await scanTree(this.ctx.config.confDir, "conf", prevManifest, (rel) => rel === INITIAL_PASSWORD_FILE)),
      };
      const roots: Record<string, string> = { db: dbDir, conf: this.ctx.config.confDir };
      for (const [label, path] of Object.entries(this.sources())) {
        Object.assign(manifest, await scanTree(path, `files/${label}`, prevManifest));
        roots[`files/${label}`] = path;
      }
      const { changed, deleted } = diffManifest(prevManifest, manifest);

      // 3. Lay out the archive with links to the selected files (no copies) and pack it.
      const tree = join(work, "tree");
      mkdirSync(tree);
      for (const e of changed) {
        const rootKey = Object.keys(roots).find((k) => e.path.startsWith(`${k}/`))!;
        const link = join(tree, e.path);
        mkdirSync(dirname(link), { recursive: true });
        symlinkSync(join(roots[rootKey]!, e.path.slice(rootKey.length + 1)), link);
      }
      const stamp = startedAt.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
      const archive = `${this.prefix}${stamp}_${kind === "full" ? "full" : "incr"}_${id.slice(0, 8)}.tar.gz`;
      const meta: BackupMeta = {
        format: 1,
        id,
        kind,
        parentId,
        baseId,
        app: this.ctx.config.app.id,
        host: this.ctx.config.hostname,
        version: this.ctx.config.version,
        createdAt: startedAt.toISOString(),
        archive,
        fileCount: changed.length,
        deleted,
        manifest,
      };
      writeFileSync(join(tree, "rond-backup.json"), JSON.stringify(meta, null, 2));
      const archivePath = join(work, archive);
      const tar = await import("tar"); // only when it is used
      // zlib of Node compresses on another thread (the one in `tar` does not), so Rond keeps answering meanwhile.
      await pipeline(tar.create({ cwd: tree, portable: true, follow: true, maxReadSize: 1024 * 1024 }, ["."]), createGzip({ chunkSize: 256 * 1024 }), createWriteStream(archivePath));
      const metaPath = join(work, `${archive}.json`);
      writeFileSync(metaPath, JSON.stringify(meta));

      // 4. Upload archive first, then metadata (metadata marks the backup as complete on the remote).
      await target.upload(archivePath, archive);
      await target.upload(metaPath, `${archive}.json`).catch(async (err) => {
        await target.remove(archive).catch(() => undefined); // nobody can restore it now, and retention would never find it
        throw err;
      });

      this.ctx.db
        .prepare("UPDATE backup_runs SET status = 'success', remote_name = ?, size_bytes = ?, file_count = ?, manifest = ?, finished_at = ? WHERE id = ?")
        .run(archive, statSync(archivePath).size, changed.length, JSON.stringify(manifest), new Date().toISOString(), id);
      this.dropManifests(targetId, id);
      this.ctx.log.info({ id, kind, archive, files: changed.length }, "backup completed");
      if (kind === "full") await this.applyRetention(row).catch((err) => this.ctx.log.warn({ err }, "backup retention failed"));
      return { id, kind, remoteName: archive };
    } catch (err) {
      this.ctx.db
        .prepare("UPDATE backup_runs SET status = 'failed', error = ?, finished_at = ? WHERE id = ?")
        .run((err as Error).message, new Date().toISOString(), id);
      throw err;
    } finally {
      if (work) await rm(work, { recursive: true, force: true });
    }
  }

  listRuns(limit = 100) {
    return this.ctx.db
      .prepare(
        `SELECT r.id, r.target_id AS targetId, t.name AS targetName, r.kind, r.parent_id AS parentId, r.base_id AS baseId, r.status,
                r.remote_name AS remoteName, r.size_bytes AS sizeBytes, r.file_count AS fileCount, r.error, r.started_at AS startedAt, r.finished_at AS finishedAt
           FROM backup_runs r LEFT JOIN backup_targets t ON t.id = r.target_id ORDER BY r.started_at DESC LIMIT ?`,
      )
      .all(limit);
  }

  /** When the last backup to one of these locations failed. null: the last one to each of them is there. */
  failedAt(targetIds: number[]): string | null {
    const last = this.ctx.db.prepare("SELECT status, started_at FROM backup_runs WHERE target_id = ? AND status <> 'running' ORDER BY started_at DESC LIMIT 1");
    const failed = targetIds.flatMap((id) => (last.all(id) as { status: string; started_at: string }[]).filter((run) => run.status === "failed"));
    return failed.map((run) => run.started_at).sort().at(-1) ?? null;
  }

  // ---- remote catalogue & retention ---------------------------------------

  async listRemote(targetId: number): Promise<Omit<BackupMeta, "manifest">[]> {
    const target = this.target(this.getTarget(targetId));
    const files = await reach(target.list());
    const names = new Set(files.map((f) => f.name));
    const metas: Omit<BackupMeta, "manifest">[] = [];
    const tmp = await mkdtemp(join(this.ctx.config.dataDir, ".catalog-"));
    const local = join(tmp, "description.json"); // the same for all of them, because together they can be large
    try {
      for (const f of files) {
        const archive = f.name.slice(0, -5);
        if (!f.name.endsWith(".tar.gz.json") || !safeArchiveName(archive) || !names.has(archive)) continue;
        if (f.size > MAX_DESCRIPTION) {
          this.ctx.log.warn({ file: f.name, size: f.size }, "backup metadata skipped, it is too large");
          continue;
        }
        await reach(target.download(f.name, local));
        try {
          const meta = metaSchema.parse(JSON.parse(readFileSync(local, "utf8")));
          // The archive next to it and no other file: retention deletes what is in here.
          if (meta.archive === archive) metas.push(meta);
        } catch (err) {
          this.ctx.log.warn({ err, file: f.name }, "unreadable backup metadata skipped"); // the other backups still count
        }
      }
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
    return metas.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  private async applyRetention(row: BackupTargetRow) {
    const keep = this.ctx.settings.get<{ retentionFull?: number }>("backup.schedule", {}).retentionFull ?? 4;
    if (keep < 1) return;
    const remote = await this.listRemote(row.id);
    // Another installation can use the same folder: its backups are not ours to delete.
    const fulls = remote.filter((m) => m.kind === "full" && m.app === this.ctx.config.app.id && m.host === this.ctx.config.hostname);
    const expiredBases = new Set(fulls.slice(keep).map((m) => m.id));
    if (expiredBases.size === 0) return;
    const target = this.target(row);
    for (const m of remote.filter((x) => expiredBases.has(x.baseId))) {
      await target.remove(m.archive);
      await target.remove(`${m.archive}.json`);
      this.ctx.log.info({ archive: m.archive }, "backup removed by retention");
    }
  }

  // ---- restore -----------------------------------------------------------

  /**
   * Downloads the chain (full + incrementals up to `backupId`), builds the restored tree and schedules it
   * to be applied on next start (the database cannot be swapped while open). Caller then restarts the service.
   */
  prepareRestore(targetId: number, backupId: string) {
    return this.exclusive(async () => {
      this.restoreError = null;
      const dir = join(this.ctx.config.dataDir, "restore");
      try {
        const chain = await this.chainOf(targetId, backupId);
        rmSync(dir, { recursive: true, force: true });
        const tree = join(dir, "tree");
        mkdirSync(tree, { recursive: true });
        const prepared = await this.unpack(targetId, backupId, chain, dir, tree);
        this.restored = true;
        return prepared;
      } catch (err) {
        rmSync(dir, { recursive: true, force: true }); // it can be large and holds the secret key of the backup
        this.restoreError = { error: err instanceof HttpError ? err.code : "error", message: (err as Error).message };
        this.ctx.log.error({ err, targetId, backupId }, "restore failed, nothing has changed");
        throw err;
      }
    });
  }

  /** The backups that are needed for this one: the full one it builds on and everything in between. */
  private async chainOf(targetId: number, backupId: string) {
    const remote = await this.listRemote(targetId);
    const byId = new Map(remote.map((m) => [m.id, m]));
    const chosen = byId.get(backupId);
    // It can have something that this version does not know, such as another folder with files. That would be lost without a word.
    if (chosen && compareVersions(chosen.version, this.ctx.config.version) > 0) throw new HttpError(409, "backup_newer", chosen.version);
    const chain: Omit<BackupMeta, "manifest">[] = [];
    for (let cur = chosen; cur; cur = cur.parentId ? byId.get(cur.parentId) : undefined) {
      chain.unshift(cur);
      if (cur.kind === "full") break;
    }
    if (chain[0]?.kind !== "full") throw new HttpError(409, "backup_incomplete", "Backup chain is incomplete: the full backup it depends on is missing");
    return chain;
  }

  private async unpack(targetId: number, backupId: string, chain: Omit<BackupMeta, "manifest">[], dir: string, tree: string) {
    const target = this.target(this.getTarget(targetId));
    const sizes = new Map((await reach(target.list())).map((f) => [f.name, f.size]));
    const tar = await import("tar");
    let finalMeta: BackupMeta | undefined;
    for (const m of chain) {
      // The metadata comes from the backup location; never let it point outside the restore folder.
      if (!safeArchiveName(m.archive) || !Array.isArray(m.deleted) || !m.deleted.every(safeRelPath)) throw damaged(`Backup metadata of ${m.id} is not valid`);
      const file = join(dir, m.archive);
      if (sizes.get(m.archive)! > roomFor(dir)) throw damaged(NO_ROOM);
      await reach(target.download(m.archive, file));
      await tar.extract({ file, cwd: tree, strict: true, filter: onlyFiles(dir) }).catch((err: Error) => Promise.reject(damaged(err.message)));
      rmSync(file);
      finalMeta = JSON.parse(readFileSync(join(tree, "rond-backup.json"), "utf8")) as BackupMeta;
      for (const p of m.deleted) rmSync(join(tree, p), { force: true });
    }
    // Drop anything not in the final manifest (safety net for deletes across the chain).
    for (const p of Object.keys(await scanTree(tree, "r"))) {
      const rel = p.slice(2); // strip "r/"
      if (rel !== "rond-backup.json" && !(rel in finalMeta!.manifest)) rmSync(join(tree, rel), { force: true });
    }
    if (!existsSync(dbFile(join(tree, "db")))) throw damaged("Restored backup has no database");
    if (!existsSync(join(tree, "conf", "secret.key"))) throw damaged("Restored backup has no secret key");
    cleanSnapshot(join(tree, "db"), this.ctx.db);
    writeFileSync(
      join(this.ctx.config.dataDir, PENDING),
      JSON.stringify({ tree, backupId, createdAt: finalMeta!.createdAt, sources: this.sources(), requestedAt: new Date().toISOString() }),
    );
    return { backupId, createdAt: finalMeta!.createdAt, chain: chain.map((c) => c.archive) };
  }
}

const NO_ROOM = "Not enough free disk space for this backup";
/** What may be added to a disk. Never all of it, because Rond has to write as well. */
function roomFor(dir: string) {
  const disk = statfsSync(dir);
  return disk.bavail * disk.bsize * 0.9;
}

/**
 * For unpacking an archive that anyone with access to the location can have made: files and folders only (a link could
 * lead out of the restore folder; our own archives have none) and no more than the disk can hold.
 */
function onlyFiles(dir: string) {
  let room = roomFor(dir);
  return (path: string, entry: unknown) => {
    const { type, size } = entry as ReadEntry;
    if (type !== "File" && type !== "Directory") throw new Error(`${path} is not a file or folder`);
    if ((room -= size) < 0) throw new Error(NO_ROOM);
    return true;
  };
}

/** Makes the database of a backup ready for use. Fails on a damaged file, while the current data is still in place. */
function cleanSnapshot(dir: string, now: Db) {
  let db: Db | undefined;
  try {
    db = openDb(dir);
    // Everybody signs in again: a session in the backup may have been ended since, by signing out or with a new password.
    // The run that made this backup was still "running" in its own copy.
    // And the next backup is a full one: retention can have removed what it would build on since then.
    db.exec("DELETE FROM sessions; DELETE FROM backup_runs WHERE status = 'running'; UPDATE backup_runs SET manifest = NULL");
    // Two copies that read one mailbox make two tickets of every mail. So it is off until somebody turns it on again, and
    // the moment tells that nobody did this by hand.
    db.prepare("UPDATE settings SET value = json_set(value, '$.on', json('false'), '$.restoredAt', ?) WHERE key = 'mailIn' AND value ->> '$.on'").run(new Date().toISOString());
    // A number that was given out since then never comes back: a link in a mail, or an answer that still waits in a
    // browser, would end up at another ticket or person.
    for (const { name, seq } of now.prepare("SELECT name, seq FROM sqlite_sequence").all() as { name: string; seq: number }[]) {
      const { changes } = db.prepare("UPDATE sqlite_sequence SET seq = max(seq, ?) WHERE name = ?").run(seq, name);
      if (!changes) db.prepare("INSERT INTO sqlite_sequence (name, seq) VALUES (?, ?)").run(name, seq);
    }
  } catch (err) {
    throw damaged((err as Error).message);
  } finally {
    db?.close();
  }
}

/** Passes on what the location said (no connection, wrong password, folder gone) under one code. */
const reach = <T>(call: Promise<T>) => call.catch((err: Error) => Promise.reject(new HttpError(502, "target_unreachable", err.message)));
const damaged = (detail: string) => new HttpError(422, "backup_damaged", detail);

/** An archive name as `run` makes it (no folders). */
export const safeArchiveName = (name: unknown) => typeof name === "string" && /^[\w.-]+\.tar\.gz$/.test(name) && !name.startsWith(".");
/** A relative path inside the backup tree: not absolute and no ".." parts. */
export const safeRelPath = (p: unknown) =>
  typeof p === "string" && p.length > 0 && !p.startsWith("/") && !p.includes("\0") && p.split("/").every((seg) => seg !== "..");

/**
 * Copies a folder. The filter lets everything through, but it makes Node copy file by file. Without one Node takes a
 * shortcut that says nothing about a full disk: a file then stops halfway, and nobody hears about it.
 */
const copyFolder = (from: string, to: string) => cpSync(from, to, { recursive: true, preserveTimestamps: true, filter: () => true });

/** Moves a folder, or copies it when it goes to another disk. */
function move(from: string, to: string) {
  try {
    renameSync(from, to);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "EXDEV") throw err;
    copyFolder(from, to);
  }
}

/** Applies a prepared restore. Must run before the database is opened. Returns true when a restore was applied. */
export function applyPendingRestore(dataDir: string, confDir: string, log: (msg: string) => void = console.log): boolean {
  const pendingFile = join(dataDir, PENDING);
  if (!existsSync(pendingFile)) return false;
  const pending = JSON.parse(readFileSync(pendingFile, "utf8")) as { tree: string; backupId: string; sources: BackupSources };
  const { tree } = pending;
  if (!existsSync(dbFile(join(tree, "db")))) {
    rmSync(pendingFile);
    log(`Restore of backup ${pending.backupId} skipped: its files are gone. Nothing has changed`);
    return false;
  }
  // Database.
  for (const suffix of ["", "-wal", "-shm"]) rmSync(`${dbFile(dataDir)}${suffix}`, { force: true });
  cpSync(dbFile(join(tree, "db")), dbFile(dataDir));
  // Configuration (includes secret.key, required to decrypt stored credentials).
  if (existsSync(join(tree, "conf"))) copyFolder(join(tree, "conf"), confDir);
  // App sources. Moved, because there may be no room for them twice. After a stop halfway the next start does the rest.
  for (const [label, path] of Object.entries(pending.sources ?? {})) {
    const src = join(tree, "files", label);
    if (!existsSync(src)) continue;
    rmSync(path, { recursive: true, force: true });
    mkdirSync(dirname(path), { recursive: true });
    move(src, path);
  }
  rmSync(pendingFile);
  rmSync(dirname(tree), { recursive: true, force: true });
  log(`Restored backup ${pending.backupId}`);
  return true;
}

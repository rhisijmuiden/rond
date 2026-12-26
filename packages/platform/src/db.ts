import { DatabaseSync, type StatementSync } from "node:sqlite";
import { join } from "node:path";

const MAX_STATEMENTS = 500;

/**
 * SQLite connection that prepares each SQL text once: `db.prepare("...")` in a request handler costs nothing extra.
 * Put values in parameters, never in the SQL. Use `.all()`, not `.iterate()`: two loops would share one statement.
 */
export class Db extends DatabaseSync {
  #statements = new Map<string, StatementSync>();
  override prepare(sql: string): StatementSync {
    let statement = this.#statements.get(sql);
    if (!statement) {
      if (this.#statements.size >= MAX_STATEMENTS) this.#statements.clear();
      this.#statements.set(sql, (statement = super.prepare(sql)));
    }
    return statement;
  }

  /**
   * All of it or nothing. `fn` cannot be async: other requests would write in the same transaction meanwhile.
   * Inside another transaction it is a part of that one: if it fails, only this part is undone and the error goes on.
   */
  transaction<T>(fn: () => T extends PromiseLike<unknown> ? never : T): T {
    const [begin, commit, rollback] = this.isTransaction
      ? ["SAVEPOINT part", "RELEASE part", "ROLLBACK TO part; RELEASE part"]
      : ["BEGIN IMMEDIATE", "COMMIT", "ROLLBACK"];
    this.exec(begin);
    try {
      const result = fn();
      this.exec(commit);
      return result;
    } catch (err) {
      if (this.isTransaction) this.exec(rollback); // SQLite already did it itself after some errors, like a full disk
      throw err;
    }
  }
}

/** UTC, ISO 8601 with "Z", so browsers never read it as local time. */
const NOW = "strftime('%Y-%m-%dT%H:%M:%SZ','now')";

export const MIGRATIONS: string[] = [
  // users.roles: JSON array of roles (see roles.ts); empty = customer.
  // users.auth_provider: 'local' (password) or 'entra' (Microsoft); external_id = "<tenant id>:<object id>".
  // sessions: see sessions.ts; times in milliseconds.
  // backup_targets.protocol: validated by the API, no CHECK, so a new protocol needs no table rebuild.
  // backup_runs.manifest: only kept for the newest backup of a target. Last column, because it can be megabytes.
  `CREATE TABLE users (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     username TEXT NOT NULL UNIQUE COLLATE NOCASE,
     password_hash TEXT NOT NULL,
     display_name TEXT,
     email TEXT,
     roles TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(roles)),
     language TEXT NOT NULL DEFAULT 'en',
     auth_provider TEXT NOT NULL DEFAULT 'local' CHECK (auth_provider IN ('local','entra')),
     external_id TEXT,
     created_at TEXT NOT NULL DEFAULT (${NOW}),
     last_seen_at TEXT
   );
   CREATE UNIQUE INDEX users_external_id ON users(external_id) WHERE external_id IS NOT NULL;
   CREATE TABLE sessions (
     token_hash TEXT PRIMARY KEY,
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     created_at INTEGER NOT NULL,
     expires_at INTEGER NOT NULL
   ) WITHOUT ROWID;
   CREATE INDEX sessions_user ON sessions(user_id);
   CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
   CREATE TABLE backup_targets (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     name TEXT NOT NULL,
     protocol TEXT NOT NULL,
     config TEXT NOT NULL,
     enabled INTEGER NOT NULL DEFAULT 1,
     created_at TEXT NOT NULL DEFAULT (${NOW})
   );
   CREATE TABLE backup_runs (
     id TEXT PRIMARY KEY,
     target_id INTEGER REFERENCES backup_targets(id) ON DELETE SET NULL,
     kind TEXT NOT NULL CHECK (kind IN ('full','incremental')),
     parent_id TEXT,
     base_id TEXT,
     status TEXT NOT NULL,
     remote_name TEXT,
     size_bytes INTEGER,
     file_count INTEGER,
     error TEXT,
     started_at TEXT NOT NULL,
     finished_at TEXT,
     manifest TEXT
   );
   CREATE INDEX backup_runs_started ON backup_runs(started_at);`,
  // users.mail_refused: the address that the mail server refused, until a mail to this person goes out.
  `ALTER TABLE users ADD COLUMN mail_refused TEXT;`,
  // users.mail_bounced: the address that a mail came back from. Not in mail_refused: Microsoft takes every mail at first, so
  // the next one that goes out says nothing.
  `ALTER TABLE users ADD COLUMN mail_bounced TEXT;`,
];

export const dbFile = (dataDir: string) => join(dataDir, "app.db");

export function openDb(dataDir: string): Db {
  const db = new Db(dbFile(dataDir));
  // WAL with NORMAL: a write does not wait for the disk, so it never holds up other requests. A crash of Rond loses
  // nothing; after a power cut the last seconds can be gone, but the file stays intact.
  db.exec("PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON;");
  return db;
}

/** Runs migrations. `scope` lets apps add their own numbered migrations next to the platform ones. */
export function migrate(db: Db, migrations: string[] = MIGRATIONS, scope = "platform") {
  db.exec(`CREATE TABLE IF NOT EXISTS migrations (scope TEXT NOT NULL, idx INTEGER NOT NULL, PRIMARY KEY (scope, idx))`);
  const done = new Set(
    (db.prepare("SELECT idx FROM migrations WHERE scope = ?").all(scope) as { idx: number }[]).map((r) => r.idx),
  );
  migrations.forEach((sql, idx) => {
    if (done.has(idx)) return;
    db.transaction(() => {
      db.exec(sql);
      db.prepare("INSERT INTO migrations (scope, idx) VALUES (?, ?)").run(scope, idx);
    });
  });
}

export class Settings {
  constructor(private db: Db) {}
  get<T>(key: string, fallback: T): T {
    const row = this.db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | undefined;
    return row ? (JSON.parse(row.value) as T) : fallback;
  }
  set(key: string, value: unknown) {
    this.db
      .prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .run(key, JSON.stringify(value));
  }
}

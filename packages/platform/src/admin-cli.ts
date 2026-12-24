import { existsSync } from "node:fs";
import { loadRuntimeConfig, type AppIdentity } from "./config.js";
import { hashPassword } from "./crypto.js";
import { Settings, dbFile, openDb } from "./db.js";
import { FIRST_ADMIN, clearInitialPassword, randomPassword, type AccountContext } from "./initial-password.js";
import { hasRole, parseRoles, serializeRoles } from "./roles.js";
import { endSessionsOf } from "./sessions.js";

/**
 * Commands for root on the machine: `rond-admin <command>` (packaging/debian/rond-admin). They use the database next to
 * the running service, so nothing has to be stopped.
 */

const usage = (app: AppIdentity) => `Usage: ${app.id}-admin reset-password [username]

Gives a local account a new random password, shows it once and signs that account out everywhere.
Without a user name this is "${FIRST_ADMIN}". That account is made again when it is gone, and is always an administrator.`;

/** Something the person at the keyboard can solve; shown without a stack trace. */
class CommandError extends Error {}

/** Returns the new password. `created`: there was no such account (only for the first administrator). */
export async function resetPassword(ctx: AccountContext, name: string = FIRST_ADMIN) {
  const password = randomPassword();
  const hash = await hashPassword(password);
  const isFirstAdmin = name.toLowerCase() === FIRST_ADMIN;
  const user = ctx.db.prepare("SELECT id, username, roles, auth_provider FROM users WHERE username = ?").get(name) as
    | { id: number; username: string; roles: string; auth_provider: string }
    | undefined;
  if (!user) {
    if (!isFirstAdmin) throw new CommandError(`There is no account "${name}".`);
    ctx.db.prepare("INSERT INTO users (username, password_hash, roles) VALUES (?, ?, ?)").run(FIRST_ADMIN, hash, serializeRoles(["admin"]));
    return { username: FIRST_ADMIN, password, created: true, isAdmin: true };
  }
  if (user.auth_provider !== "local") throw new CommandError(`"${user.username}" signs in with Microsoft and has no password here.`);
  const roles = parseRoles(user.roles);
  if (isFirstAdmin) roles.push("admin");
  ctx.db.prepare("UPDATE users SET password_hash = ?, roles = ? WHERE id = ?").run(hash, serializeRoles(roles), user.id);
  endSessionsOf(ctx.db, user.id);
  clearInitialPassword(ctx, user.id);
  return { username: user.username, password, created: false, isAdmin: hasRole({ roles }, "admin") };
}

/** Runs a command and returns the exit code. */
export async function runAdminCommand(app: AppIdentity, args: string[], print: (text: string) => void = console.log): Promise<number> {
  const [command, username, ...rest] = args;
  if (command !== "reset-password" || rest.length || username?.startsWith("-")) {
    print(usage(app));
    return command === "help" || command === "--help" ? 0 : 1;
  }
  try {
    const config = loadRuntimeConfig(app);
    if (!existsSync(dbFile(config.dataDir))) throw new CommandError(`${app.name} has no database in ${config.dataDir} yet. Start it first.`);
    const db = openDb(config.dataDir);
    const done = await resetPassword({ config, db, settings: new Settings(db) }, username).finally(() => db.close());
    print(`${done.created ? "Created administrator" : "New password for"} ${done.username}:\n\n  ${done.password}\n`);
    print(`This is shown once. Sign in with it and change it under your account.${done.isAdmin ? "" : "\nNote: this account is not an administrator."}`);
    return 0;
  } catch (err) {
    if (!(err instanceof CommandError)) throw err;
    print(err.message);
    return 1;
  }
}

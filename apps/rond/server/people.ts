import { parseRoles, type Db, type Role } from "@rond/platform";
import * as z from "zod";

export interface Person {
  id: number;
  name: string;
}
export interface Colleague extends Person {
  roles: Role[];
}

const NAME = "COALESCE(NULLIF(TRIM(display_name), ''), username)";

/** Everyone with a role, by name. */
export function staff(db: Db): Colleague[] {
  const rows = db.prepare(`SELECT id, ${NAME} AS name, roles FROM users WHERE roles != '[]' ORDER BY name COLLATE NOCASE, id`).all() as { id: number; name: string; roles: string }[];
  return rows.map(({ id, name, roles }) => ({ id, name, roles: parseRoles(roles) })).filter((p) => p.roles.length > 0);
}

export const staffIds = (db: Db) => new Set<number | null>(staff(db).map((p) => p.id));

export const onlyPerson = ({ id, name }: Person): Person => ({ id, name });

/** Looks up names. The result gives null for no id and for an account that was deleted. */
export function peopleById(db: Db, wanted: (number | null | undefined)[]): (id: number | null | undefined) => Person | null {
  const rows = db.prepare(`SELECT id, ${NAME} AS name FROM users WHERE id IN (SELECT value FROM json_each(?))`).all(JSON.stringify([...new Set(wanted)].filter((id) => id != null))) as unknown as Person[];
  const found = new Map(rows.map((r) => [r.id, onlyPerson(r)]));
  return (id) => found.get(id ?? 0) ?? null;
}

/**
 * Who gets the reports of a category: the people in it; nobody there: all fixers; no fixers at all: the administrators.
 * It is chosen as if the people in `except` are not there, unless there is nobody else.
 */
export function goesTo(db: Db, except: (number | null)[] = []): (categoryId: number) => Person[] {
  const everyone = staff(db);
  const others = everyone.filter((p) => !except.includes(p.id));
  const members = db.prepare("SELECT category_id, user_id FROM category_fixers").all() as { category_id: number; user_id: number }[];
  return (categoryId) => {
    const inCategory = new Set(members.filter((m) => m.category_id === categoryId).map((m) => m.user_id));
    const choices = [others, everyone].flatMap((people) => [people.filter((p) => inCategory.has(p.id)), people.filter((p) => p.roles.includes("fixer")), people.filter((p) => p.roles.includes("admin"))]);
    return (choices.find((list) => list.length > 0) ?? []).map(onlyPerson);
  };
}

/** Whether someone wants mail about new reports. Yes, until they turn it off. */
export function wantsMailAboutNew(db: Db, userId: number) {
  const row = db.prepare("SELECT mail_new FROM person_settings WHERE user_id = ?").get(userId) as { mail_new: number } | undefined;
  return row?.mail_new !== 0;
}

/** Where mail for someone goes: the address in the account, or else the user name when that is one (Microsoft accounts). */
export function mailAddress(user: { email: string | null; username: string }): string | null {
  return [user.email, user.username].find((v) => z.email().safeParse(v).success) ?? null;
}

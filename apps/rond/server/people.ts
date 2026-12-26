import { parseRoles, type Db, type Role } from "@rond/platform";
import * as z from "zod";

export interface Person {
  id: number;
  name: string;
}
export interface Colleague extends Person {
  roles: Role[];
  /** There is an address to mail to, so somebody who gets a ticket also hears about it. */
  reachable: boolean;
}

const NAME = "COALESCE(NULLIF(TRIM(display_name), ''), username)";

/** Everyone with a role, by name. */
export function staff(db: Db): Colleague[] {
  const rows = db.prepare(`SELECT id, ${NAME} AS name, roles, email, username FROM users WHERE roles != '[]' ORDER BY name COLLATE NOCASE, id`).all() as {
    id: number;
    name: string;
    roles: string;
    email: string | null;
    username: string;
  }[];
  return rows.map((r) => ({ id: r.id, name: r.name, roles: parseRoles(r.roles), reachable: mailAddress(r) !== null })).filter((p) => p.roles.length > 0);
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
 * It is chosen as if the people in `except` are not there, unless there is nobody else. Whoever has no mail address would
 * not hear about it, so they only count when nobody has one: anybody else with a role comes first, also a project lead.
 */
export function goesTo(db: Db, except: (number | null)[] = []): (categoryId: number) => Person[] {
  const everyone = staff(db);
  const members = db.prepare("SELECT category_id, user_id FROM category_fixers").all() as { category_id: number; user_id: number }[];
  return (categoryId) => {
    const inCategory = new Set(members.filter((m) => m.category_id === categoryId).map((m) => m.user_id));
    const inOrder = (people: Colleague[]) => [people.filter((p) => inCategory.has(p.id)), people.filter((p) => p.roles.includes("fixer")), people.filter((p) => p.roles.includes("admin"))];
    const choices = [everyone.filter((p) => p.reachable), everyone].flatMap((people) => {
      const others = people.filter((p) => !except.includes(p.id));
      return [...inOrder(others), ...inOrder(people), others, people];
    });
    return (choices.find((list) => list.length > 0) ?? []).map(onlyPerson);
  };
}

/** Whether someone wants mail about new reports. Yes, until they turn it off. */
export function wantsMailAboutNew(db: Db, userId: number) {
  const row = db.prepare("SELECT mail_new FROM person_settings WHERE user_id = ?").get(userId) as { mail_new: number } | undefined;
  return row?.mail_new !== 0;
}

/** Who hears about a ticket in this category that nobody works on, and can take it. As if the people in `except` are not there. */
export const candidates = (db: Db, categoryId: number, except?: (number | null)[]) =>
  goesTo(db, except)(categoryId)
    .map((p) => p.id)
    .filter((id) => wantsMailAboutNew(db, id));

/** Where mail for someone goes: the address in the account, or else the user name when that is one (Microsoft accounts). */
export function mailAddress(user: { email: string | null; username: string }): string | null {
  return [user.email, user.username].find((v) => z.email().safeParse(v).success) ?? null;
}

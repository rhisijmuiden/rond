import { patch } from "./api.ts";
import { unsaved } from "./sending.ts";

/** Per field, what goes along when that one is changed. */
export type Along<T> = { [K in keyof T]?: (keyof T)[] };

/**
 * What is different in `now`, field by field. A password takes its server along (`along`), or it would go to the one that a
 * colleague filled in meanwhile. Not the other way round: whoever only changes the port leaves the password of a colleague alone.
 */
export function editsIn<T extends object>(before: T, now: T, along: Along<T>) {
  const changed = (Object.keys(now) as (keyof T)[]).filter((key) => JSON.stringify(now[key]) !== JSON.stringify(before[key]));
  return Object.fromEntries(changed.flatMap((key) => [key, ...(along[key] ?? [])]).map((key) => [key, now[key]])) as Partial<T>;
}

/**
 * Saves what somebody changed on a settings page. The server leaves the rest as it is: all of the page would also put
 * back what a colleague changed since it was opened, and that can be hours ago.
 */
export async function saveEdits<T extends object>(url: string, edits: Partial<T>) {
  const data = await patch<T>(url, edits);
  // Also when somebody walked on to another page meanwhile, but not when they typed more before that.
  if (JSON.stringify(unsaved.get(url)) === JSON.stringify(edits)) unsaved.delete(url);
  return data;
}

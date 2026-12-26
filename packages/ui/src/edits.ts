import { get, put } from "./api.ts";
import { unsaved } from "./sending.ts";

/**
 * What is different in `now`, field by field. The fields in `together` say one thing: when one of them is different, the
 * others go along. Or a password would go to the server that a colleague filled in meanwhile.
 */
export function editsIn<T extends object>(before: T, now: T, together: (keyof T)[] = []) {
  const changed = (Object.keys(now) as (keyof T)[]).filter((key) => JSON.stringify(now[key]) !== JSON.stringify(before[key]));
  const all = changed.some((key) => together.includes(key)) ? new Set([...changed, ...together]) : changed;
  return Object.fromEntries([...all].map((key) => [key, now[key]])) as Partial<T>;
}

/**
 * Saves what somebody changed on a settings page, over what the server has by now. All of the page would also put back
 * what a colleague changed since it was opened, and that can be hours ago.
 */
export async function saveEdits<T extends object>(url: string, edits: Partial<T>, toPayload: (data: T) => object) {
  const data = await put<T>(url, toPayload({ ...(await get<T>(url)), ...edits }));
  unsaved.delete(url); // also when somebody walked on to another page meanwhile
  return data;
}

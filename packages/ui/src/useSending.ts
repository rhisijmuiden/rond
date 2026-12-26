import { useLayoutEffect, useSyncExternalStore } from "react";
import { formOf, type Draft, type Pictures } from "./sending";
import { useSession } from "./session";

/** A form with pictures that goes on with sending when someone walks on to another page, and is as it stands when they come back. */
export function useSending<D extends Draft, S>(key: string, /** Both must be constants. */ empty: D, pictures: Pictures<D["attachments"][number]>) {
  const form = formOf<D, S>(useSession().user!.id, key, empty, pictures);
  // A normal effect cleans up a moment after the form has gone. What comes in during that moment would reach nobody.
  useLayoutEffect(() => form.show(), [form]);
  return { ...form, ...useSyncExternalStore(form.watch, form.get) };
}
export type Sending<D extends Draft, S> = ReturnType<typeof useSending<D, S>>;

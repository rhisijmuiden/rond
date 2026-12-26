import { readDraft, useSession, writeDraft } from "@rond/ui";
import { useEffect, useState } from "react";

/** So long after the last tick somebody begins again. */
const KEPT = 12 * 60 * 60_000;
interface Kept {
  done: string[];
  /** When the last tick was. */
  at: number;
}
const NOTHING: Kept = { done: [], at: 0 };

/** With a number in front: two steps with the same name are not the same one. */
const namesOf = (steps: readonly string[]) => steps.map((name, i) => `${steps.slice(0, i + 1).filter((other) => other === name).length} ${name}`);

export const keptOf = (done: Iterable<number>, steps: readonly string[], at = Date.now()): Kept => {
  const names = namesOf(steps);
  return { done: [...done].map((step) => names[step - 1]!), at };
};
/** Which steps are done, by their names: when a colleague corrects step 2, the tick at step 5 stays where it is. */
export const doneOf = ({ done, at }: Kept, steps: readonly string[], now = Date.now()): ReadonlySet<number> => new Set(now - at < KEPT ? namesOf(steps).flatMap((name, i) => (done.includes(name) ? [i + 1] : [])) : []);

/** How far somebody is in a how-to. In the browser, because a phone loads the page again when they come back from another app. */
export function useSteps(article: number, steps: readonly string[]) {
  const { user } = useSession();
  const [kept, setKept] = useState(() => readDraft(user!.id, `steps.${article}`, NOTHING));
  const write = (next: Kept) => writeDraft(user!.id, `steps.${article}`, next, NOTHING);
  const put = (done: Iterable<number>) => {
    const next = keptOf(done, steps);
    setKept(next.done.length > 0 ? next : NOTHING);
    write(next.done.length > 0 ? next : NOTHING);
  };
  useEffect(() => {
    if (kept.at === 0) return;
    const timer = setTimeout(() => put([]), kept.at + KEPT - Date.now());
    return () => clearTimeout(timer);
  }, [kept]);
  return { done: doneOf(kept, steps), put, /** What is on the screen stays there, and is gone the next time. */ forget: () => write(NOTHING) };
}

import { useCallback, useRef, useState } from "react";
import { readDraft, writeDraft } from "./drafts";
import { useSession } from "./session";

/** A form that survives a reload or an accidental click away. Returns the draft, a way to change parts of it, and one to empty it. */
export function useDraft<T extends object>(key: string, /** Must be a constant. */ empty: T) {
  const userId = useSession().user!.id;
  const [draft, setDraft] = useState(() => readDraft(userId, key, empty));
  const latest = useRef(draft);
  const change = useCallback(
    (patch: Partial<T>) => {
      latest.current = { ...latest.current, ...patch };
      writeDraft(userId, key, latest.current, empty);
      setDraft(latest.current);
    },
    [userId, key, empty],
  );
  const clear = useCallback(() => change(empty), [change, empty]);
  return [draft, change, clear] as const;
}

import { useLayoutEffect, useRef, useState } from "react";
import { dismiss, tell, type Outcome } from "./sending";
import { session, useSession } from "./session";

/**
 * For a dialog that saves something: whether it is busy, and why it failed. It cannot be closed meanwhile, but somebody
 * can walk on with the Back button or a link in it. Then a line on the next page says `failed`, with the reason.
 */
export function useSaving(failed: Pick<Outcome, "title" | "text">) {
  const { user } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const here = useRef(false);
  useLayoutEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);
  const save = async (work: () => Promise<unknown>) => {
    const form = JSON.stringify(failed);
    dismiss((o) => o.form === form); // that was about the time before
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      if (here.current) setError(e);
      else if (session.get().user?.id === user!.id) tell({ ...failed, form, error: e });
    }
    setBusy(false);
  };
  return { busy, error, save };
}

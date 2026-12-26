/**
 * Signing out has to work without a connection as well: the next one behind this screen must not find the session open.
 * So this browser keeps a mark with who is leaving. As long as it is there, every page first ends that session.
 */
const MARK = "rond.leaving";
/** The same for this page alone, for when the storage of the browser is switched off or full. */
let mark: string | null = null;

export function startLeaving(userId: number) {
  try {
    localStorage.setItem(MARK, String(userId));
  } catch {
    mark = String(userId);
  }
}

/** Who is leaving, or null. */
export function whoLeaves(): string | null {
  try {
    return mark ?? localStorage.getItem(MARK);
  } catch {
    return mark;
  }
}

/** Ends the session of who is leaving, and never the one of somebody who came after. True when it is over, also when it already was. */
export async function endSession(userId: string): Promise<boolean> {
  try {
    const signal = AbortSignal.timeout?.(10_000); // Safari does not have it before version 16
    const { ok, status } = await fetch("/api/auth/logout", { method: "POST", headers: { "X-Rond-User": userId }, signal });
    if (!ok && status !== 401) return false;
  } catch {
    return false; // no connection
  }
  try {
    localStorage.removeItem(MARK);
  } catch {
    /* there is no mark */
  }
  return true;
}

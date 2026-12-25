/**
 * What someone typed and did not send yet. It stays in this tab, under the id of the person, and goes away when they
 * sign out: a studio has shared computers.
 */
const PREFIX = "rond.draft.";
const nameOf = (userId: number, key: string) => `${PREFIX}${userId}.${key}`;
/** Off from the moment someone signs out: a picture that was still on its way must not bring their text back. */
let keeping = true;

export function readDraft<T extends object>(userId: number, key: string, empty: T): T {
  try {
    return { ...empty, ...JSON.parse(sessionStorage.getItem(nameOf(userId, key)) ?? "{}") };
  } catch {
    return empty;
  }
}

/** An empty draft is not kept. */
export function writeDraft<T extends object>(userId: number, key: string, draft: T, empty: T) {
  if (!keeping) return;
  try {
    if (JSON.stringify(draft) === JSON.stringify(empty)) sessionStorage.removeItem(nameOf(userId, key));
    else sessionStorage.setItem(nameOf(userId, key), JSON.stringify(draft));
  } catch {
    /* storage is off or full: the text lasts as long as the page */
  }
}

/** Throws away every draft because someone signed out, or every draft except those of the person who is in now. */
export function clearDrafts(except?: number) {
  keeping = except !== undefined;
  try {
    const drafts = Object.keys(sessionStorage).filter((name) => name.startsWith(PREFIX) && !(except !== undefined && name.startsWith(nameOf(except, ""))));
    for (const name of drafts) sessionStorage.removeItem(name);
  } catch {
    /* storage is off, so there is nothing in it */
  }
}

/**
 * The language that somebody picks before signing in. It goes to their account right after. Only in this tab and for a few
 * minutes, enough to sign in at Microsoft: on a shared computer, whoever signs in after that can be somebody else.
 */
const KEY = "rond.language.pending";
const LASTS_MS = 5 * 60_000;

export function setPendingLanguage(language: "en" | "nl") {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ language, at: Date.now() }));
  } catch {
    /* storage unavailable */
  }
}

export function takePendingLanguage(): "en" | "nl" | null {
  try {
    const { language, at } = JSON.parse(sessionStorage.getItem(KEY) ?? "{}");
    sessionStorage.removeItem(KEY);
    return Date.now() - at < LASTS_MS ? language : null;
  } catch {
    return null;
  }
}

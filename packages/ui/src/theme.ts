import { useSyncExternalStore } from "react";

export type Theme = "light" | "dark";

/** apps/rond/web/public/theme.js reads the same key before the first paint. */
const KEY = "rond.theme";
const media = window.matchMedia("(prefers-color-scheme: dark)");

function stored(): Theme | null {
  try {
    const v = localStorage.getItem(KEY);
    return v === "light" || v === "dark" ? v : null;
  } catch {
    return null;
  }
}

/** Follows the system until someone picks a theme; after that the choice is kept in this browser. */
let current: Theme = stored() ?? (media.matches ? "dark" : "light");
const listeners = new Set<() => void>();

function apply(next: Theme) {
  current = next;
  document.documentElement.dataset.theme = next;
  listeners.forEach((l) => l());
}
apply(current);
media.addEventListener("change", (e) => {
  if (!stored()) apply(e.matches ? "dark" : "light");
});

export function setTheme(next: Theme) {
  try {
    localStorage.setItem(KEY, next);
  } catch {
    /* storage unavailable: the choice lasts until the page closes */
  }
  apply(next);
}

const subscribe = (l: () => void) => (listeners.add(l), () => listeners.delete(l));
export const useTheme = () => useSyncExternalStore(subscribe, () => current);

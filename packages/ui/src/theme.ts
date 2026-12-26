import { useSyncExternalStore } from "react";
import { watched } from "./watched";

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
const theme = watched<Theme>(stored() ?? (media.matches ? "dark" : "light"));

function apply(next: Theme) {
  document.documentElement.dataset.theme = next;
  theme.set(next);
}
apply(theme.get());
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

export const useTheme = () => useSyncExternalStore(theme.watch, theme.get);

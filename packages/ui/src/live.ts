import { useCallback, useSyncExternalStore } from "react";
import { ApiError, get } from "./api.ts";
import { watched } from "./watched.ts";

/**
 * Data that keeps itself up to date. Everything on the page that asks for the same address shares one copy and one
 * request. It is fetched again every half minute and when the window gets the focus, as long as the window can be seen
 * and somebody used it in the last hour: a forgotten window must not keep a session alive.
 */
const EVERY = 30_000;
const FORGOTTEN = 60 * 60_000;
/** So young that asking again makes no sense. */
const FRESH = 3_000;
/** A request that takes longer than this is given up on. */
const STUCK = 60_000;
/** Longer than a tap takes. */
const TAP = 500;

export interface Live<T> {
  data: T | undefined;
  /** Why the last attempt failed. When there is `data` as well, that is the answer from before. */
  error: unknown;
}

interface Entry {
  state: Live<unknown>;
  watchers: Set<() => void>;
  loading: boolean;
  /** When it was last asked for. */
  askedAt: number;
  /** How many attempts in a row came to nothing. */
  failed: number;
  /** Goes up with every change, so a slow answer never replaces a newer one. */
  version: number;
}

const NOTHING: Live<never> = { data: undefined, error: null };
const entries = new Map<string, Entry>();
let started = false;
let usedAt = 0;
/** Nobody used this window for so long that it stopped asking. */
const isForgotten = () => Date.now() - usedAt > FORGOTTEN;

function entryOf(url: string): Entry {
  let entry = entries.get(url);
  if (!entry) entries.set(url, (entry = { state: NOTHING, watchers: new Set(), loading: false, askedAt: 0, failed: 0, version: 0 }));
  return entry;
}

/** Why the page stands still, when it does: the server does not answer, or nobody used this window for an hour. */
export const standstill = watched<"failing" | "forgotten" | null>(null);
function checkStandstill() {
  const shown = [...entries.values()].filter((entry) => entry.watchers.size > 0);
  // One time is a hiccup. Without an answer from before, the page itself says that it could not be loaded.
  const failing = shown.some((entry) => entry.failed > 1 && entry.state.data !== undefined);
  const now = shown.length > 0 && isForgotten() ? "forgotten" : failing ? "failing" : null;
  if (now !== standstill.get()) standstill.set(now);
}

/** Tells the page, unless nothing changed: then whatever someone is doing there is left alone. */
function show(entry: Entry, state: Live<unknown>) {
  const same = state.error === entry.state.error && JSON.stringify(state.data) === JSON.stringify(entry.state.data);
  entry.failed = state.error ? entry.failed + 1 : 0;
  if (!same) {
    entry.state = state;
    for (const watcher of entry.watchers) watcher();
  }
  checkStandstill();
}

async function load(url: string) {
  const entry = entryOf(url);
  const version = ++entry.version;
  entry.loading = true;
  entry.askedAt = Date.now();
  let next: Live<unknown>;
  try {
    next = { data: await get(url), error: null };
  } catch (error) {
    const gone = error instanceof ApiError && (error.status === 403 || error.status === 404);
    next = { data: gone ? undefined : entry.state.data, error };
  }
  if (version !== entry.version) return;
  entry.loading = false;
  show(entry, next);
}

/** `again`: what failed is asked for at once, also when that was a moment ago. */
function loadIfOld(url: string, entry: Entry, again: boolean) {
  const age = Math.abs(Date.now() - entry.askedAt); // the clock can be set back
  if (entry.loading && age >= EVERY) entry.failed++; // no answer in all that time counts as well
  if (age >= (entry.loading ? STUCK : again && entry.state.error ? 0 : FRESH)) void load(url);
}

function refreshAll(e?: Event) {
  if (document.hidden) return;
  for (const [url, entry] of entries) {
    if (entry.watchers.size === 0) continue;
    if (isForgotten()) entry.failed = 1; // so it is told at once when the first attempt after this fails
    else loadIfOld(url, entry, e?.type === "online"); // coming back to the window gives two events, and must not count as two failures
  }
  // An <img> tries only once: a picture that got lost on the way is asked for again like the rest.
  const pictures = isForgotten() ? [] : document.querySelectorAll<HTMLImageElement>('img[src^="/api/"]');
  for (const img of pictures) {
    if (!img.complete || img.naturalWidth > 0) continue;
    const address = img.getAttribute("src")!;
    img.removeAttribute("src"); // Safari does nothing with the address that is there already
    img.src = address;
  }
  checkStandstill();
}

/** A press that is over. A screen reader sends nothing but the click. */
const PRESSES = ["pointerup", "click", "keydown"];

function used(e?: Event) {
  const stopped = standstill.get() === "forgotten";
  if (stopped && e && !PRESSES.includes(e.type)) return; // whoever scrolls or aims at something needs a page that stands still
  usedAt = Date.now();
  if (stopped) setTimeout(refreshAll, TAP); // before that, the page must not move under the finger
}

/** Somebody looks at this window again: that is using it as well. */
function back() {
  if (document.hidden) return;
  used();
  if (standstill.get() !== "forgotten") refreshAll(); // else the press that gives the window the focus is still to come
}

function start() {
  started = true;
  usedAt = Date.now();
  setInterval(refreshAll, EVERY);
  document.addEventListener("visibilitychange", back);
  window.addEventListener("focus", back);
  window.addEventListener("online", refreshAll);
  for (const type of ["pointermove", "pointerdown", "wheel", ...PRESSES]) window.addEventListener(type, used, { passive: true, capture: true });
}

/** Asks for an address for as long as `watcher` wants to hear about it. `useLive` is the way to do this in a component. */
export function watch(url: string, watcher: () => void) {
  if (!started) start();
  const entry = entryOf(url);
  entry.watchers.add(watcher);
  loadIfOld(url, entry, true);
  return () => {
    entry.watchers.delete(watcher);
    if (entry.watchers.size === 0) entry.failed = Math.min(entry.failed, 1); // whoever comes back hears it when the next attempt fails as well
    checkStandstill();
  };
}

export const stateOf = (url: string | null) => (url && entries.get(url)?.state) || NOTHING;
/** When the last answer of this address was asked for, and when somebody last used this window. */
export const askedAt = (url: string) => entryOf(url).askedAt;
export const lastUsed = () => usedAt;

/** The answer of a GET address, kept up to date while it is on the page. `null`: nothing to load yet. */
export function useLive<T>(url: string | null): Live<T> & { refresh: () => Promise<void> } {
  const subscribe = useCallback((watcher: () => void) => (url ? watch(url, watcher) : () => undefined), [url]);
  const state = useSyncExternalStore(subscribe, () => stateOf(url)) as Live<T>;
  const refresh = useCallback(async () => {
    if (url) await load(url);
  }, [url]);
  return { ...state, refresh };
}

/** Shows what another call already answered with. */
export function setLive(url: string, data: unknown) {
  const entry = entryOf(url);
  entry.version++;
  entry.loading = false;
  entry.askedAt = Date.now();
  show(entry, { data, error: null });
}

/** After a change: fetches everything under this address that is on the page, and the rest as soon as it is shown again. */
export async function refreshLive(prefix: string, except?: string) {
  const old = [...entries].filter(([url]) => url.startsWith(prefix) && url !== except);
  for (const [, entry] of old) entry.askedAt = 0;
  await Promise.all(old.filter(([, entry]) => entry.watchers.size > 0).map(([url]) => load(url)));
}

/** Forgets everything, for when somebody else sits down behind this screen. */
export function clearLive() {
  for (const [url, entry] of entries) {
    entry.version++;
    entry.loading = false;
    entry.askedAt = 0;
    if (entry.watchers.size > 0) show(entry, NOTHING);
    else entries.delete(url);
  }
}

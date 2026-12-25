import { useCallback, useSyncExternalStore } from "react";
import { ApiError, get } from "./api.ts";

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
  /** Goes up with every change, so a slow answer never replaces a newer one. */
  version: number;
}

const NOTHING: Live<never> = { data: undefined, error: null };
const entries = new Map<string, Entry>();
let started = false;
let usedAt = 0;

function entryOf(url: string): Entry {
  let entry = entries.get(url);
  if (!entry) entries.set(url, (entry = { state: NOTHING, watchers: new Set(), loading: false, askedAt: 0, version: 0 }));
  return entry;
}

/** Tells the page, unless nothing changed: then whatever someone is doing there is left alone. */
function show(entry: Entry, state: Live<unknown>) {
  if (state.error === entry.state.error && JSON.stringify(state.data) === JSON.stringify(entry.state.data)) return;
  entry.state = state;
  for (const watcher of entry.watchers) watcher();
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

function loadIfOld(url: string, entry: Entry) {
  const age = Date.now() - entry.askedAt;
  if (age >= (entry.loading ? STUCK : FRESH)) void load(url);
}

function refreshAll() {
  if (document.hidden || Date.now() - usedAt > FORGOTTEN) return;
  for (const [url, entry] of entries) if (entry.watchers.size > 0) loadIfOld(url, entry);
}

function used() {
  const forgotten = Date.now() - usedAt > FORGOTTEN;
  usedAt = Date.now();
  if (forgotten) refreshAll();
}

function start() {
  started = true;
  usedAt = Date.now();
  setInterval(refreshAll, EVERY);
  document.addEventListener("visibilitychange", refreshAll);
  for (const type of ["focus", "online"]) window.addEventListener(type, refreshAll);
  for (const type of ["pointermove", "pointerdown", "keydown", "wheel"]) window.addEventListener(type, used, { passive: true, capture: true });
}

/** Asks for an address for as long as `watcher` wants to hear about it. `useLive` is the way to do this in a component. */
export function watch(url: string, watcher: () => void) {
  if (!started) start();
  const entry = entryOf(url);
  entry.watchers.add(watcher);
  loadIfOld(url, entry);
  return () => void entry.watchers.delete(watcher);
}

export const stateOf = (url: string | null) => (url && entries.get(url)?.state) || NOTHING;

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

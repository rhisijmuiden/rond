import { useSyncExternalStore } from "react";
import { get, put, showsPerson } from "./api.ts";
import { clearDrafts } from "./drafts.ts";
import { currentLanguage, showLanguage, takePendingLanguage, type Language } from "./i18n/index.ts";
import { endSession, startLeaving, whoLeaves } from "./leaving.ts";
import { clearLive } from "./live.ts";
import { hasRole, type Role } from "./roles.ts";
import { isMessageOut, stopSending, tellInterrupted } from "./sending.ts";
import { watched } from "./watched.ts";

export interface SessionUser {
  id: number;
  username: string;
  displayName: string | null;
  email: string | null;
  roles: Role[];
  language: Language;
  authProvider: "local" | "entra";
}
export interface SsoInfo {
  provider: "entra";
  label: string | null;
}
export type Channel = "production" | "test";
/** Everyone gets app, version and channel; the server details are for administrators only. */
export interface SystemInfo {
  app: { id: string; name: string };
  version: string;
  channel: Channel;
  packaged?: boolean;
  hostname?: string;
  os?: string;
}
export interface UpdateCheck {
  current: string;
  channel: Channel;
  latest: string | null;
  available: boolean;
  isDowngrade: boolean;
  releaseUrl?: string;
  canApply: boolean;
  checkedAt: string;
}
export interface UpdateSettings {
  channel: Channel;
  autoCheck: boolean;
  repository: string;
}
export interface UpdateInfo {
  settings: UpdateSettings;
  lastCheck: UpdateCheck | null;
  /** From the moment that somebody presses the button. `state` is still the one of before until the package is there. */
  applying: boolean;
  state: { status: "installing" | "installed" | "failed"; error?: string; at: string } | null;
}

interface State {
  /** "leaving": somebody signs out, but the server cannot be reached. */
  status: "loading" | "failed" | "anonymous" | "ready" | "leaving";
  user: SessionUser | null;
  /** They want to sign out, but a message of theirs is still on its way. */
  askFirst: boolean;
  /** The session of whoever was on this page came to an end without them signing out. */
  ended: boolean;
  /** Microsoft sign-in, when it is switched on. */
  sso: SsoInfo | null;
  /** The first administrator password is still in use (only reported to administrators). */
  initialPasswordInUse: boolean;
  /** undefined: not there yet, null: it could not be loaded. */
  info?: SystemInfo | null;
  /** Only for administrators. */
  update: UpdateInfo | null;
}
interface StatusResponse {
  user: SessionUser | null;
  sso: SsoInfo | null;
  initialPasswordInUse?: boolean;
}

const EMPTY: State = { status: "loading", user: null, askFirst: false, ended: false, sso: null, initialPasswordInUse: false, update: null };
/** Who is behind this screen. `useSession` is the way to follow it in a component. */
export const session = watched(EMPTY);
const change = (values: Partial<State>) => session.set({ ...session.get(), ...values });

type Person = Pick<SessionUser, "id" | "roles">;
/** Somebody signs out, here or in another tab. This page ends at the start page then. */
let leaving = false;
/** The page is about to be replaced: nothing on it counts any more. */
let over = false;
/** Goes up with every question. */
let asked = 0;
/** The newest question that was answered: an older answer that comes in after that changes nothing. */
let answered = 0;
/** Who came in according to another tab, while this one was still waiting for an answer. */
let named: Person | null = null;

/** Tells the other tabs of this browser who is in now, or who is signing out. */
const tabs = new BroadcastChannel("rond.who");
const tell = ({ id, roles }: Person, leaves = false) => tabs.postMessage({ id, roles, leaves });
/** Where tabs of the first test version listen. Those take every message for a sign-out, and throw away what is typed there. */
const older = new BroadcastChannel("rond");
/** With other roles somebody sees other pages. */
const isSame = (a: Person, b: Person) => a.id === b.id && a.roles.join() === b.roles.join();

/** Takes everything of this person off the screen, and stops what is on its way. */
function blank() {
  session.set(EMPTY);
  stopSending();
  clearLive();
}

function startOver(load: () => void) {
  over = true;
  blank();
  load();
}

/**
 * The language of the account wins, unless another one was picked on the login page just now. The first administrator was
 * made during the installation, so for them it is the language that they see, until they have a password of their own.
 */
async function syncLanguage(user: SessionUser, isFirst: boolean) {
  const picked = takePendingLanguage() ?? (isFirst ? currentLanguage() : null);
  if (picked && picked !== user.language) {
    user.language = picked;
    await put("/api/auth/profile", { language: picked }).catch(() => undefined);
  }
  if (user.language !== currentLanguage()) showLanguage(user.language);
}

/** Asks who is in. As long as somebody is leaving, that comes first. */
export async function refresh(): Promise<void> {
  const mine = ++asked;
  const late = () => over || mine < answered;
  const leaves = whoLeaves();
  if (leaves || leaving) {
    leaving = true;
    // The address goes as well: it can tell what somebody was looking at. Without a mark another tab was first.
    if (!leaves || (await endSession(leaves))) startOver(() => location.replace("/"));
    else if (!late()) session.set({ ...EMPTY, status: "leaving" });
    return;
  }
  try {
    const { user, sso, initialPasswordInUse } = await get<StatusResponse>("/api/auth/status");
    if (late()) return;
    answered = mine;
    const { user: before, ended } = session.get();
    if (user && before && !isSame(user, before)) return startOver(() => location.reload());
    showsPerson(user?.id);
    if (user) await syncLanguage(user, !!initialPasswordInUse && user.authProvider === "local");
    if (late()) return;
    const told = named;
    named = null;
    if (told && !(user && isSame(user, told))) return askAnew(); // this answer can be from just before
    if (!user) {
      blank();
      return change({ status: "anonymous", sso, ended: !!before || ended }); // drafts stay: the session may just have ended while someone was typing
    }
    tell(user);
    clearDrafts(user.id);
    if (!before) tellInterrupted(user.id);
    change({ status: "ready", user, sso, initialPasswordInUse: !!initialPasswordInUse });
    // Only for the menu and the update notice: the page does not wait for these, and does not go away without them.
    const [info, update] = await Promise.all([get<SystemInfo>("/api/system/info"), hasRole(user, "admin") ? get<UpdateInfo>("/api/system/update") : null]).catch(
      () => [session.get().info ?? null, session.get().update] as const,
    );
    if (!late()) change({ info, update });
  } catch {
    // Keep what is on the screen during a short hiccup; only a first load has nothing to show.
    if (!late() && session.get().status !== "ready") session.set({ ...EMPTY, status: "failed" });
  }
}

/** What was asked before this does not count any more. */
function askAnew() {
  answered = asked + 1;
  return refresh();
}

/** Everything of this person goes at once. The session follows as soon as the server can be reached. */
function leave() {
  leaving = true;
  blank();
  clearDrafts();
  return askAnew();
}

export async function signOut(sure?: boolean) {
  const { user } = session.get();
  if (!user) return;
  if (!sure && (await isMessageOut())) {
    change({ askFirst: true });
    const timer = setInterval(async () => {
      if (session.get().askFirst && (await isMessageOut())) return;
      clearInterval(timer);
      stay(); // it has ended, and the question lies over the line that says how
    }, 1_000);
    return;
  }
  startLeaving(user.id);
  tell(user, true);
  await leave();
  if (over) older.postMessage("signed out in a newer page"); // not before that, because those ask right away who is in
}

const stay = () => change({ askFirst: false });

/** What another tab tells. This one never answers, or they would keep each other busy. */
function heard({ data: { leaves, ...person } }: MessageEvent<Person & { leaves: boolean }>) {
  const { user, status } = session.get();
  if (leaves) {
    if (!user || user.id === person.id) void leave();
  } else if (user ? !isSame(user, person) : status === "anonymous") startOver(() => location.reload());
  else if (status === "loading") named = person;
  else if (!user) void askAnew();
}

/** Once, before the first page is drawn. */
export function startSession() {
  const again = () => ["leaving", "failed"].includes(session.get().status) && void refresh();
  setInterval(again, 5_000);
  window.addEventListener("online", again);
  window.addEventListener("rond:unauthorized", () => void refresh());
  tabs.addEventListener("message", heard);
  older.addEventListener("message", ({ data }) => data === "signed out" && void leave());
  // A browser can bring back a page as it was when it was left. After signing out that is an empty one.
  window.addEventListener("pageshow", (e) => e.persisted && (over ? location.reload() : void refresh()));
  void refresh();
}

function setUpdate(patch: Partial<UpdateInfo>) {
  const { update } = session.get();
  if (update) change({ update: { ...update, ...patch } });
}

export const useSession = () => ({ ...useSyncExternalStore(session.watch, session.get), refresh, signOut, stay, setUpdate });

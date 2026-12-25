import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { get, post, put } from "./api";
import { clearDrafts } from "./drafts";
import { currentLanguage, showLanguage, takePendingLanguage, type Language } from "./i18n";
import { clearLive } from "./live";
import { hasRole, type Role } from "./roles";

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
  state: { status: "installing" | "installed" | "failed"; error?: string; at: string } | null;
}

interface State {
  status: "loading" | "failed" | "anonymous" | "ready";
  user: SessionUser | null;
  /** Microsoft sign-in, when it is switched on. */
  sso: SsoInfo | null;
  /** The first administrator password is still in use (only reported to administrators). */
  initialPasswordInUse: boolean;
  info: SystemInfo | null;
  /** Only for administrators. */
  update: UpdateInfo | null;
}
interface Session extends State {
  setUpdate: (patch: Partial<UpdateInfo>) => void;
  refresh: () => Promise<void>;
  signOut: () => Promise<void>;
}

const Ctx = createContext<Session | null>(null);
const EMPTY: State = { status: "loading", user: null, sso: null, initialPasswordInUse: false, info: null, update: null };

interface StatusResponse {
  user: SessionUser | null;
  sso: SsoInfo | null;
  initialPasswordInUse?: boolean;
}

/** The language of the account wins, unless another one was picked on the login page just now. */
async function syncLanguage(user: SessionUser) {
  const picked = takePendingLanguage();
  if (picked && picked !== user.language) {
    user.language = picked;
    await put("/api/auth/profile", { language: picked }).catch(() => undefined);
  }
  if (user.language !== currentLanguage()) showLanguage(user.language);
}

/** Tells the other tabs of this browser that someone signed out. */
const tabs = new BroadcastChannel("rond");

/** The next one behind this screen may be somebody else. */
function forgetPerson() {
  clearDrafts();
  clearLive();
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState(EMPTY);
  const refresh = useCallback(async () => {
    try {
      const { user, sso, initialPasswordInUse } = await get<StatusResponse>("/api/auth/status");
      if (!user) {
        clearLive();
        return setState({ ...EMPTY, status: "anonymous", sso }); // drafts stay: the session may just have ended while someone was typing
      }
      clearDrafts(user.id);
      await syncLanguage(user);
      const [info, update] = await Promise.all([get<SystemInfo>("/api/system/info"), hasRole(user, "admin") ? get<UpdateInfo>("/api/system/update") : null]);
      setState({ status: "ready", user, sso, initialPasswordInUse: !!initialPasswordInUse, info, update });
    } catch {
      // Keep what is on the screen during a short hiccup; only a first load has nothing to show.
      setState((s) => (s.status === "ready" ? s : { ...EMPTY, status: "failed" }));
    }
  }, []);
  useEffect(() => {
    void refresh();
    const ended = () => void refresh();
    const signedOut = () => {
      forgetPerson();
      ended();
    };
    window.addEventListener("rond:unauthorized", ended);
    tabs.addEventListener("message", signedOut);
    return () => {
      window.removeEventListener("rond:unauthorized", ended);
      tabs.removeEventListener("message", signedOut);
    };
  }, [refresh]);
  const signOut = useCallback(async () => {
    forgetPerson();
    await post("/api/auth/logout").catch(() => undefined);
    tabs.postMessage("signed out");
    await refresh();
  }, [refresh]);
  const setUpdate = useCallback((patch: Partial<UpdateInfo>) => setState((s) => ({ ...s, update: s.update && { ...s.update, ...patch } })), []);
  return <Ctx.Provider value={{ ...state, refresh, signOut, setUpdate }}>{children}</Ctx.Provider>;
}

export function useSession() {
  const s = useContext(Ctx);
  if (!s) throw new Error("useSession outside SessionProvider");
  return s;
}

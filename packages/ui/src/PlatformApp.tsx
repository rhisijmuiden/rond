import { DatabaseBackup, KeyRound, Mail, PackageCheck, UserRoundCog } from "lucide-react";
import { Component, StrictMode, Suspense, lazy, useEffect, useState, type ComponentType, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { isOld } from "./api";
import { brandFavicon } from "./brand";
import { AppShell, type NavGroup, type NavItem } from "./components/AppShell";
import { LoadFailed, Loading } from "./components/ui";
import { ignoreStrayPresses } from "./doublePress";
import { initI18n, type AppTranslations } from "./i18n";
import { AccountPage } from "./pages/Account";
import { LoginPage, Unreachable } from "./pages/Login";
import { hasRole, type Access } from "./roles";
import { holdsSomething, losesSomething } from "./sending";
import { startSession, useSession } from "./session";
import "./theme";

export interface AppRoute {
  path: string;
  element: ReactNode;
  /** Only for people with this role; others go to the start page. */
  role?: Access;
}

export interface PlatformAppOptions {
  appName: string;
  /** Menu of the app itself, shown above the admin group. */
  nav: NavGroup[];
  /** Pages of the app that belong in the admin group. */
  adminNav?: NavItem[];
  routes: AppRoute[];
  /** App-specific texts, merged with the shared ones. */
  translations: AppTranslations;
}

const pages: (() => Promise<unknown>)[] = [];

/** A page that is downloaded apart from the rest: `lazyPage(() => import("./pages/People"), "PeoplePage")`. */
export function lazyPage<K extends string>(load: () => Promise<Record<K, ComponentType>>, name: K) {
  pages.push(load);
  return lazy(async () => {
    try {
      return { default: (await load())[name] };
    } catch (e) {
      await loadNewVersion();
      throw e;
    }
  });
}

const PeoplePage = lazyPage(() => import("./pages/People"), "PeoplePage");
const SsoPage = lazyPage(() => import("./pages/Sso"), "SsoPage");
const MailPage = lazyPage(() => import("./pages/Mail"), "MailPage");
const BackupPage = lazyPage(() => import("./pages/Backup"), "BackupPage");
const UpdatesPage = lazyPage(() => import("./pages/Updates"), "UpdatesPage");
const ChangelogPage = lazyPage(() => import("./pages/Changelog"), "ChangelogPage");

const adminGroup = (extra: NavItem[] = []): NavGroup => ({
  label: "nav.admin",
  role: "admin",
  items: [
    { to: "/people", label: "nav.people", icon: UserRoundCog },
    ...extra,
    { to: "/settings/sign-in", label: "nav.sso", icon: KeyRound },
    { to: "/settings/mail", label: "nav.mail", icon: Mail },
    { to: "/settings/backup", label: "nav.backup", icon: DatabaseBackup },
    { to: "/settings/updates", label: "nav.updates", icon: PackageCheck },
  ],
});

const platformRoutes: AppRoute[] = [
  { path: "/people", element: <PeoplePage />, role: "admin" },
  { path: "/settings/sign-in", element: <SsoPage />, role: "admin" },
  { path: "/settings/mail", element: <MailPage />, role: "admin" },
  { path: "/settings/backup", element: <BackupPage />, role: "admin" },
  { path: "/settings/updates", element: <UpdatesPage />, role: "admin" },
  { path: "/changelog", element: <ChangelogPage /> },
  { path: "/account", element: <AccountPage /> },
];

/** Downloads the other pages when the first one has been on the screen for a moment, so a tap in the menu does not have to wait. What got lost comes when somebody goes there, if need be by loading everything again: Safari does not ask for it a second time. */
function FetchAhead() {
  useEffect(() => {
    const timer = setTimeout(() => pages.forEach((load) => load().catch(() => undefined)), 1500);
    return () => clearTimeout(timer);
  }, []);
  return null;
}

/** When going on to a new version did not work. On a bad line not every tap has to wait for that again. */
let failedAt = 0;
/** The page that somebody opened. After an update it does not come from memory, but from the server, and everything else along with it. */
function Opened({ children }: { children: ReactNode }) {
  const [old, setOld] = useState(() => (reloading || (isOld() && Date.now() - failedAt >= 60_000)) && mayReload());
  useEffect(() => {
    if (!old) return;
    // When the server needs longer than this to answer, the page from memory is better than a new one.
    void loadNewVersion(1_000).finally(() => {
      failedAt = Date.now();
      setOld(false);
    });
  }, [old]);
  return old ? <Loading /> : children;
}

/** Keeps the menu standing when a page breaks or cannot be downloaded. */
class PageBoundary extends Component<{ path: string; children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError = () => ({ failed: true });
  override componentDidUpdate({ path }: { path: string }) {
    if (this.state.failed && path !== this.props.path) this.setState({ failed: false });
  }
  override render() {
    return this.state.failed ? <LoadFailed onRetry={async () => (await rondAnswers()) && reload()} /> : this.props.children;
  }
}

function Gate({ nav, routes }: Pick<PlatformAppOptions, "nav" | "routes">) {
  const { status, user, refresh } = useSession();
  const { pathname } = useLocation();
  if (status === "loading") return <Loading />;
  if (status === "failed" || status === "leaving") return <Unreachable leaving={status === "leaving"} onRetry={refresh} />;
  if (status === "anonymous") return <LoginPage />;
  return (
    <AppShell nav={nav}>
      <PageBoundary path={pathname}>
        <Suspense fallback={<Loading />}>
          <Opened key={pathname}>
            <Routes>
              {[...routes, ...platformRoutes]
                .filter((r) => hasRole(user, r.role))
                .map((r) => (
                  <Route key={r.path} path={r.path} element={r.element} />
                ))}
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Opened>
          <FetchAhead />
        </Suspense>
      </PageBoundary>
    </AppShell>
  );
}

/** Comes before loading the page again: without a connection nothing of it would be left. A proxy answers as well when Rond does not. */
function rondAnswers(within = 10_000) {
  const stop = new AbortController(); // Safari has no AbortSignal.timeout before version 16
  setTimeout(() => stop.abort(), within);
  return fetch("/api/system/health", { cache: "no-store", signal: stop.signal }).then((r) => r.ok, () => false);
}

let reloading = false;
/** Lasts until the new page is there, so what is on the screen stays there meanwhile. Not for ever: the browser can ask whether somebody is sure. */
const reload = () =>
  new Promise<void>((done) => {
    reloading = true;
    location.reload();
    setTimeout(() => {
      reloading = false;
      done();
    }, 10_000);
  });

const RELOADED = "rond.reloadedAt";
/** Not over and over, and not while somebody would miss something by it. Never without storage: what they typed would be gone. */
function mayReload() {
  try {
    return !holdsSomething() && (reloading || Date.now() - Number(sessionStorage.getItem(RELOADED)) >= 60_000);
  } catch {
    return false;
  }
}

/** After an update the pages of the previous version are gone from the server: this loads the new version, when that can be done. */
async function loadNewVersion(within?: number) {
  if (!mayReload()) return;
  // Somebody can go on to another page while the new one is on its way. Without asking for that one they would end up on the one before.
  if (!reloading && !((await rondAnswers(within)) && mayReload())) return;
  try {
    sessionStorage.setItem(RELOADED, String(Date.now()));
  } catch {
    return; // it is full, so what they typed is not in it either
  }
  await reload();
}

export function mountPlatformApp({ appName, nav, adminNav, routes, translations }: PlatformAppOptions) {
  initI18n(translations, appName);
  startSession();
  ignoreStrayPresses();
  window.addEventListener("beforeunload", (e) => losesSomething() && e.preventDefault()); // asks whether they are sure
  document.title = appName;
  const icon = Object.assign(document.createElement("link"), { rel: "icon", type: "image/svg+xml", href: brandFavicon });
  document.head.append(icon);
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <BrowserRouter>
        <Gate nav={[...nav, adminGroup(adminNav)]} routes={routes} />
      </BrowserRouter>
    </StrictMode>,
  );
}

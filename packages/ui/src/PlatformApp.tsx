import { DatabaseBackup, KeyRound, Mail, PackageCheck, UserRoundCog } from "lucide-react";
import { Component, StrictMode, Suspense, lazy, type ComponentType, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { brandFavicon } from "./brand";
import { AppShell, type NavGroup, type NavItem } from "./components/AppShell";
import { LoadFailed, Loading } from "./components/ui";
import { initI18n, type AppTranslations } from "./i18n";
import { AccountPage } from "./pages/Account";
import { LoginPage } from "./pages/Login";
import { hasRole, type Access } from "./roles";
import { SessionProvider, useSession } from "./session";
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

/** A page that is only downloaded when someone opens it: `lazyPage(() => import("./pages/People"), "PeoplePage")`. */
export function lazyPage<K extends string>(load: () => Promise<Record<K, ComponentType>>, name: K) {
  return lazy(async () => ({ default: (await load())[name] }));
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

/** Keeps the menu standing when a page breaks or cannot be downloaded. */
class PageBoundary extends Component<{ path: string; children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError = () => ({ failed: true });
  override componentDidUpdate({ path }: { path: string }) {
    if (this.state.failed && path !== this.props.path) this.setState({ failed: false });
  }
  override render() {
    return this.state.failed ? <LoadFailed onRetry={() => location.reload()} /> : this.props.children;
  }
}

function Gate({ nav, routes }: Pick<PlatformAppOptions, "nav" | "routes">) {
  const { status, user, refresh } = useSession();
  const { pathname } = useLocation();
  if (status === "loading") return <Loading />;
  if (status === "failed") return <LoadFailed onRetry={() => void refresh()} />;
  if (status === "anonymous") return <LoginPage />;
  return (
    <AppShell nav={nav}>
      <PageBoundary path={pathname}>
        <Suspense fallback={<Loading />}>
          <Routes>
            {[...routes, ...platformRoutes]
              .filter((r) => hasRole(user, r.role))
              .map((r) => (
                <Route key={r.path} path={r.path} element={r.element} />
              ))}
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </PageBoundary>
    </AppShell>
  );
}

/** After an update the pages of the previous version are gone from the server: load the new version, but not over and over. */
function reloadAfterUpdate() {
  const KEY = "rond.reloadedAt";
  window.addEventListener("vite:preloadError", () => {
    try {
      if (Date.now() - Number(sessionStorage.getItem(KEY)) < 60_000) return;
      sessionStorage.setItem(KEY, String(Date.now()));
      location.reload();
    } catch {
      /* storage is off; the page offers to try again */
    }
  });
}

export function mountPlatformApp({ appName, nav, adminNav, routes, translations }: PlatformAppOptions) {
  initI18n(translations, appName);
  reloadAfterUpdate();
  document.title = appName;
  const icon = Object.assign(document.createElement("link"), { rel: "icon", type: "image/svg+xml", href: brandFavicon });
  document.head.append(icon);
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <BrowserRouter>
        <SessionProvider>
          <Gate nav={[...nav, adminGroup(adminNav)]} routes={routes} />
        </SessionProvider>
      </BrowserRouter>
    </StrictMode>,
  );
}

import { DatabaseBackup, KeyRound, Mail, PackageCheck, UsersRound } from "lucide-react";
import { StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { brandFavicon } from "./brand";
import { AppShell, type NavGroup } from "./components/AppShell";
import { LoadFailed, Loading } from "./components/ui";
import { initI18n, type AppTranslations } from "./i18n";
import { AccountPage } from "./pages/Account";
import { BackupPage } from "./pages/Backup";
import { ChangelogPage } from "./pages/Changelog";
import { LoginPage } from "./pages/Login";
import { MailPage } from "./pages/Mail";
import { PeoplePage } from "./pages/People";
import { SsoPage } from "./pages/Sso";
import { UpdatesPage } from "./pages/Updates";
import { hasRole, type Role } from "./roles";
import { SessionProvider, useSession } from "./session";
import "./theme";

export interface AppRoute {
  path: string;
  element: ReactNode;
  /** Only for people with this role; others go to the start page. */
  role?: Role;
}

export interface PlatformAppOptions {
  appName: string;
  /** Menu of the app itself, shown above the admin group. */
  nav: NavGroup[];
  routes: AppRoute[];
  /** App-specific texts, merged with the shared ones. */
  translations: AppTranslations;
}

const adminNav: NavGroup = {
  label: "nav.admin",
  role: "admin",
  items: [
    { to: "/people", label: "nav.people", icon: UsersRound },
    { to: "/settings/sign-in", label: "nav.sso", icon: KeyRound },
    { to: "/settings/mail", label: "nav.mail", icon: Mail },
    { to: "/settings/backup", label: "nav.backup", icon: DatabaseBackup },
    { to: "/settings/updates", label: "nav.updates", icon: PackageCheck },
  ],
};

const platformRoutes: AppRoute[] = [
  { path: "/people", element: <PeoplePage />, role: "admin" },
  { path: "/settings/sign-in", element: <SsoPage />, role: "admin" },
  { path: "/settings/mail", element: <MailPage />, role: "admin" },
  { path: "/settings/backup", element: <BackupPage />, role: "admin" },
  { path: "/settings/updates", element: <UpdatesPage />, role: "admin" },
  { path: "/changelog", element: <ChangelogPage /> },
  { path: "/account", element: <AccountPage /> },
];

function Gate({ nav, routes }: Pick<PlatformAppOptions, "nav" | "routes">) {
  const { status, user, refresh } = useSession();
  if (status === "loading") return <Loading />;
  if (status === "failed") return <LoadFailed onRetry={() => void refresh()} />;
  if (status === "anonymous") return <LoginPage />;
  return (
    <AppShell nav={[...nav, adminNav]}>
      <Routes>
        {[...routes, ...platformRoutes]
          .filter((r) => hasRole(user, r.role))
          .map((r) => (
            <Route key={r.path} path={r.path} element={r.element} />
          ))}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AppShell>
  );
}

export function mountPlatformApp({ appName, nav, routes, translations }: PlatformAppOptions) {
  initI18n(translations, appName);
  document.title = appName;
  const icon = Object.assign(document.createElement("link"), { rel: "icon", type: "image/svg+xml", href: brandFavicon });
  document.head.append(icon);
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <BrowserRouter>
        <SessionProvider>
          <Gate nav={nav} routes={routes} />
        </SessionProvider>
      </BrowserRouter>
    </StrictMode>,
  );
}

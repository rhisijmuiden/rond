import { Info, LogOut, ShieldAlert, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { NavLink, useLocation } from "react-router-dom";
import { post, put } from "../api";
import { brandLogoOnDark, brandName } from "../brand";
import { LANGUAGES, currentLanguage, showLanguage, type Language } from "../i18n";
import { hasRole, type Role } from "../roles";
import { useSession } from "../session";
import { setTheme, useTheme } from "../theme";
import { Avatar } from "./Avatar";
import { InfoDialog } from "./InfoDialog";
import { Segmented, cx } from "./ui";
import { Wordmark } from "./Wordmark";

export interface NavItem {
  to: string;
  /** i18n key */
  label: string;
  icon: LucideIcon;
  /** Only the exact path counts as this item (for "/"). */
  end?: boolean;
  /** Hide from people without this role (admins see everything). */
  role?: Role;
}
export interface NavGroup {
  /** i18n key */
  label: string;
  role?: Role;
  items: NavItem[];
}

/** The language switch. Signed in, the choice is stored in the account as well. */
export function LanguageSwitch({ onPick, className }: { onPick?: (lang: Language) => void; className?: string }) {
  const { t } = useTranslation();
  return (
    <Segmented
      label={t("nav.language")}
      value={currentLanguage()}
      options={LANGUAGES.map((l) => ({ value: l.code, label: l.short, title: l.label }))}
      onChange={(lang) => {
        showLanguage(lang);
        onPick?.(lang);
      }}
      className={className}
    />
  );
}

/** "van IJmond360": the organisation behind this installation, with its own logo. */
export function Byline() {
  const { t } = useTranslation();
  return (
    <span className="flex items-center gap-[7px] text-xs text-sidebar-fg/80">
      {t("nav.by")}
      <img src={brandLogoOnDark} alt={brandName} className="block h-[22px]" />
    </span>
  );
}

const ROW = "flex min-h-11 items-center gap-[11px] rounded-md px-3 font-medium whitespace-nowrap transition-colors";
const IDLE = "text-sidebar-fg hover:bg-white/7 hover:text-white";

function Navigation({ nav }: { nav: NavGroup[] }) {
  const { t } = useTranslation();
  const { user } = useSession();
  const { pathname } = useLocation();
  const ref = useRef<HTMLElement>(null);
  // On a phone the menu is one row that scrolls sideways: keep the current page in sight.
  useEffect(() => {
    const row = ref.current!;
    const item = row.querySelector<HTMLElement>('[aria-current="page"]');
    if (item && row.scrollWidth > row.clientWidth) row.scrollLeft = item.offsetLeft - (row.clientWidth - item.offsetWidth) / 2;
  }, [pathname]);

  const groups = nav
    .filter((g) => hasRole(user, g.role))
    .map((g) => ({ ...g, items: g.items.filter((i) => hasRole(user, i.role)) }))
    .filter((g) => g.items.length > 0);
  return (
    <nav
      ref={ref}
      aria-label={t("nav.menu")}
      className="relative flex min-h-0 gap-1 overflow-x-auto [scrollbar-width:none] max-md:-mx-3.5 max-md:px-3.5 md:min-h-32 md:flex-1 md:flex-col md:gap-[18px] md:overflow-x-hidden md:overflow-y-auto"
    >
      {groups.map((g) => (
        <div key={g.label} className="flex gap-1 md:flex-col md:gap-0.5">
          <h2 className="px-3 pb-1 font-sans text-xs font-normal text-sidebar-fg/80 max-md:sr-only">{t(g.label)}</h2>
          <ul className="flex gap-1 md:flex-col md:gap-0.5">
            {g.items.map((item) => (
              <li key={item.to}>
                <NavLink to={item.to} end={item.end} className={({ isActive }) => cx(ROW, "focus-visible:-outline-offset-2", isActive ? "bg-brand text-white dark:bg-brand-dark" : IDLE)}>
                  <item.icon className="size-5 shrink-0" strokeWidth={1.8} aria-hidden />
                  {t(item.label)}
                </NavLink>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}

function Account() {
  const { t } = useTranslation();
  const { user, refresh } = useSession();
  if (!user) return null;
  const name = user.displayName || user.username;
  return (
    <div className="flex items-center gap-1 md:-mx-1">
      <NavLink
        to="/account"
        aria-label={`${t("account.title")}: ${name}`}
        className={({ isActive }) => cx("flex min-h-11 min-w-0 items-center gap-2.5 rounded-md transition-colors md:flex-1 md:px-2 md:py-1.5", isActive ? "md:bg-white/12" : "md:hover:bg-white/7")}
      >
        <Avatar id={user.id} name={name} className="size-11 md:size-9" />
        <span className="min-w-0 leading-tight max-md:hidden">
          <span className="block truncate font-semibold text-white">{name}</span>
          <span className="block truncate text-xs text-sidebar-fg/80">{(user.roles.length ? user.roles : ["customer"]).map((r) => t(`roles.${r}.name`)).join(", ")}</span>
        </span>
      </NavLink>
      <button
        type="button"
        aria-label={t("nav.logout")}
        title={t("nav.logout")}
        onClick={() => void post("/api/auth/logout").finally(refresh)}
        className={cx("grid size-11 shrink-0 place-items-center rounded-md max-md:hidden", IDLE)}
      >
        <LogOut className="size-[18px]" strokeWidth={1.8} aria-hidden />
      </button>
    </div>
  );
}

function Sidebar({ nav, onInfo }: { nav: NavGroup[]; onInfo: () => void }) {
  const { t } = useTranslation();
  const { info, update } = useSession();
  const theme = useTheme();
  const updateReady = !!update?.lastCheck?.available;
  return (
    <div className="on-dark flex flex-col gap-2.5 bg-sidebar p-3.5 text-sidebar-fg md:sticky md:top-0 md:h-dvh md:w-[236px] md:shrink-0 md:gap-[22px] md:overflow-y-auto md:pt-[26px] md:pb-4">
      <div className="flex items-center justify-between px-1 text-white md:flex-col md:items-start md:gap-2 md:px-3">
        <Wordmark className="h-6 md:h-[31px]" />
        <Byline />
      </div>
      <Navigation nav={nav} />
      <div className="flex gap-2 md:flex-col">
        <div className="max-md:order-last md:border-t md:border-white/10 md:pt-3">
          <Account />
        </div>
        <LanguageSwitch className="max-md:flex-1" onPick={(language) => void put("/api/auth/profile", { language }).catch(() => undefined)} />
        <Segmented
          label={t("nav.theme")}
          value={theme}
          options={[
            { value: "light", label: t("nav.light") },
            { value: "dark", label: t("nav.dark") },
          ]}
          onChange={setTheme}
          className="max-md:flex-[1.3]"
        />
        <button type="button" onClick={onInfo} className={cx(ROW, IDLE, "max-md:w-11 max-md:justify-center max-md:px-0")}>
          <span className="relative">
            <Info className="size-5" strokeWidth={1.8} aria-hidden />
            {updateReady && <span className="absolute -top-1 -right-1 size-2.5 rounded-full border-2 border-sidebar bg-accent" />}
          </span>
          <span className="flex-1 text-left max-md:sr-only">
            {t("nav.info")}
            {updateReady && <span className="sr-only">: {t("nav.updateReady")}</span>}
          </span>
          <span className="font-mono text-xs max-md:hidden">v{info?.version}</span>
        </button>
      </div>
    </div>
  );
}

/** Warns administrators as long as the password from the installation still works. */
function InitialPasswordBanner() {
  const { t } = useTranslation();
  const { initialPasswordInUse, user } = useSession();
  if (!initialPasswordInUse) return null;
  return (
    <div className="flex items-start gap-3 bg-warn-soft px-4 py-3 text-warn md:px-10">
      <ShieldAlert className="mt-0.5 size-[18px] shrink-0" aria-hidden />
      <p>
        {t("auth.initialPassword")}{" "}
        <NavLink to={user?.authProvider === "local" ? "/account" : "/people"} className="font-semibold whitespace-nowrap underline underline-offset-3">
          {t("auth.initialPasswordAction")}
        </NavLink>
      </p>
    </div>
  );
}

export function AppShell({ nav, children }: { nav: NavGroup[]; children: ReactNode }) {
  const { t } = useTranslation();
  const [infoOpen, setInfoOpen] = useState(false);
  const { pathname } = useLocation();
  const main = useRef<HTMLElement>(null);
  const firstPage = useRef(true);
  // A new page starts at the top, and screen readers and the keyboard go along with it.
  useEffect(() => {
    if (firstPage.current) {
      firstPage.current = false;
      return;
    }
    window.scrollTo(0, 0);
    main.current?.focus({ preventScroll: true });
  }, [pathname]);
  return (
    <div className="min-h-dvh md:flex">
      <a href="#main" className="absolute top-2 left-2 z-20 -translate-y-20 rounded-md bg-surface px-4 py-2.5 font-semibold shadow-card focus:translate-y-0">
        {t("nav.skip")}
      </a>
      <Sidebar nav={nav} onInfo={() => setInfoOpen(true)} />
      <div className="min-w-0 flex-1">
        <InitialPasswordBanner />
        <main ref={main} id="main" tabIndex={-1} className="max-w-[1240px] px-4 pt-[22px] pb-7 outline-none md:px-10 md:pt-[34px] md:pb-10">
          {children}
        </main>
      </div>
      {infoOpen && <InfoDialog onClose={() => setInfoOpen(false)} />}
    </div>
  );
}

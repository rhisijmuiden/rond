import { Info, LogOut, ShieldAlert, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState, type ComponentType, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { NavLink, useLocation, useNavigationType } from "react-router-dom";
import { put } from "../api";
import { brandLogoOnDark, brandLogoOnLight, brandName } from "../brand";
import { LANGUAGES, currentLanguage, showLanguage, type Language } from "../i18n";
import { useKeepFocus } from "../keepFocus";
import { hasRole, type Access } from "../roles";
import { useSession } from "../session";
import { setTheme, useTheme } from "../theme";
import { Avatar } from "./Avatar";
import { ConfirmDialog } from "./Dialog";
import { InfoDialog } from "./InfoDialog";
import { Outcomes } from "./Outcomes";
import { Standstill } from "./Standstill";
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
  role?: Access;
  /** Shown behind the label, such as a `NavCount`. */
  badge?: ComponentType;
}
export interface NavGroup {
  /** i18n key */
  label: string;
  role?: Access;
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

/** The logo of the organisation, for the dark surfaces. A light contrast theme of Windows makes those white. */
export const BrandLogo = ({ className }: { className: string }) => (
  <picture>
    <source media="(forced-colors: active) and (prefers-color-scheme: light)" srcSet={brandLogoOnLight} />
    <img src={brandLogoOnDark} alt={brandName} className={className} />
  </picture>
);

/** "van IJmond360": the organisation behind this installation, with its own logo. */
function Byline() {
  const { t } = useTranslation();
  return (
    <span className="flex items-center gap-[7px] text-xs text-sidebar-fg/80">
      {t("nav.by")}
      <BrandLogo className="block h-[22px]" />
    </span>
  );
}

/** A number behind a menu item. `label` says what is counted, for who cannot see where it stands. */
export function NavCount({ value, label, news }: { value: number; label: string; /** Something new for this person: stands out. */ news?: boolean }) {
  if (!value) return null;
  return (
    <span className={cx("ml-auto grid h-5 min-w-5 place-items-center rounded-full px-1.5 font-mono text-xs", "max-md:absolute max-md:top-px max-md:left-[calc(50%+5px)] max-md:ml-0 max-md:h-4.5 max-md:min-w-4.5 max-md:px-1 max-md:text-[0.6875rem]", news ? "bg-white font-semibold text-ink" : "bg-white/14 text-white")}>
      <span aria-hidden>{value > 99 ? "99+" : value}</span>
      <span className="sr-only">{`, ${label}`}</span>
    </span>
  );
}

const ROW = "flex min-h-11 items-center gap-[11px] rounded-md px-3 font-medium whitespace-nowrap transition-colors";
/** On a phone the picture stands above the word: seven of them nearly fit where four did. */
const ON_PHONE = "max-md:relative max-md:min-h-[52px] max-md:min-w-[54px] max-md:flex-col max-md:justify-center max-md:gap-[3px] max-md:px-1.5 max-md:py-1 max-md:text-xs";
const IDLE = "text-sidebar-fg hover:bg-white/7 hover:text-white";

function Navigation({ nav }: { nav: NavGroup[] }) {
  const { t } = useTranslation();
  const { user } = useSession();
  const { pathname } = useLocation();
  const ref = useRef<HTMLElement>(null);
  // Keep the current page in sight: on a phone the menu is a row that scrolls sideways, on a low screen a column that scrolls down.
  useEffect(() => {
    const menu = ref.current!;
    const show = () => {
      const item = menu.querySelector<HTMLElement>('[aria-current="page"]');
      if (!item) return;
      const { offsetTop: top, offsetHeight: height } = item;
      if (menu.scrollHeight === menu.clientHeight) menu.scrollLeft = item.offsetLeft - (menu.clientWidth - item.offsetWidth) / 2;
      // Down only when it is cut off or almost: what you just clicked stays under the pointer.
      else if (top < menu.scrollTop || top + 1.5 * height > menu.scrollTop + menu.clientHeight) menu.scrollTop = top - (menu.clientHeight - height) / 2;
    };
    // The letters and the numbers come in later, and make the row longer.
    const watcher = new ResizeObserver(show);
    for (const group of menu.children) watcher.observe(group);
    // Whoever moves the row aside is about to press something else in it.
    const over = new AbortController();
    for (const touch of ["pointerdown", "wheel", "focusin"]) menu.addEventListener(touch, () => watcher.disconnect(), { passive: true, signal: over.signal });
    return () => {
      over.abort();
      watcher.disconnect();
    };
  }, [pathname]);

  const groups = nav
    .filter((g) => hasRole(user, g.role))
    .map((g) => ({ ...g, items: g.items.filter((i) => hasRole(user, i.role)) }))
    .filter((g) => g.items.length > 0);
  return (
    <nav
      ref={ref}
      aria-label={t("nav.menu")}
      className={cx(
        "relative -mx-3.5 flex min-h-0 gap-1 overflow-x-auto px-3.5 max-md:[scrollbar-width:none] md:-mb-[22px] md:min-h-32 md:flex-1 md:flex-col md:gap-[18px] md:overflow-x-hidden md:overflow-y-auto",
        "md:more-below md:scroll-pb-[22px] md:pr-0 md:pb-[22px] md:[scrollbar-width:thin]",
      )}
    >
      {groups.map((g) => (
        <div key={g.label} className="flex gap-1 max-md:flex-auto md:w-52 md:flex-col md:gap-0.5">
          <h2 className="px-3 pb-1 font-sans text-xs font-normal text-sidebar-fg/80 max-md:sr-only">{t(g.label)}</h2>
          <ul className="flex gap-1 max-md:flex-auto md:flex-col md:gap-0.5">
            {g.items.map((item) => (
              <li key={item.to} className="max-md:flex-auto">
                <NavLink to={item.to} end={item.end} className={({ isActive }) => cx(ROW, ON_PHONE, "focus-visible:-outline-offset-2", isActive ? "bg-brand text-white dark:bg-brand-dark" : IDLE)}>
                  <item.icon className="size-5 shrink-0" strokeWidth={1.8} aria-hidden />
                  {t(item.label)}
                  {item.badge && <item.badge />}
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
  const { user, signOut } = useSession();
  if (!user) return null;
  const name = user.displayName || user.username;
  return (
    <div className="flex items-center gap-1 md:-mx-1">
      <NavLink
        to="/account"
        className={({ isActive }) => cx("flex min-h-11 min-w-0 items-center gap-2.5 rounded-md transition-colors md:flex-1 md:px-2 md:py-1.5", isActive ? "md:bg-white/12" : "md:hover:bg-white/7")}
      >
        <Avatar id={user.id} name={name} className="size-11 text-sm md:size-9 md:text-xs" />
        <span className="sr-only">{t("account.title")}: </span>
        <span className="min-w-0 leading-tight max-md:sr-only">
          <span className="block truncate font-semibold text-white">{name}</span>
          <span className="block truncate text-xs text-sidebar-fg/80">{(user.roles.length ? user.roles : ["customer"]).map((r) => t(`roles.${r}.name`)).join(", ")}</span>
        </span>
      </NavLink>
      <button
        type="button"
        aria-label={t("nav.logout")}
        title={t("nav.logout")}
        onClick={() => void signOut()}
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
    <header
      className={cx(
        "on-dark flex flex-col gap-2.5 bg-sidebar p-3.5 text-sidebar-fg print:hidden md:sticky md:top-0 md:h-dvh md:w-[14.75rem] md:shrink-0 md:gap-[22px] md:overflow-y-auto md:pt-[26px] md:pb-4",
        "md:[scrollbar-color:rgb(255_255_255/0.35)_transparent] md:[scrollbar-width:thin]",
      )}
    >
      <div className="flex items-center justify-between px-1 text-white md:flex-col md:items-start md:gap-2 md:px-3">
        <Wordmark className="h-6 md:h-[31px]" />
        <Byline />
      </div>
      <Navigation nav={nav} />
      <div className="flex justify-end gap-2 max-md:flex-wrap md:flex-col">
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
          className="max-md:flex-[1.7]"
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
          {info && <span className="font-mono text-xs max-md:hidden">v{info.version}</span>}
        </button>
      </div>
    </header>
  );
}

/** Warns administrators as long as the password from the installation still works. */
function InitialPasswordBanner() {
  const { t } = useTranslation();
  const { initialPasswordInUse, user } = useSession();
  if (!initialPasswordInUse) return null;
  return (
    <aside className="flex items-start gap-3 bg-warn-soft px-4 py-3 text-warn md:px-10 print:hidden">
      <ShieldAlert className="mt-0.5 size-[18px] shrink-0" aria-hidden />
      <p>
        {t("auth.initialPassword")}{" "}
        <NavLink to={user?.authProvider === "local" ? "/account" : "/people"} className="font-semibold whitespace-nowrap underline underline-offset-3">
          {t("auth.initialPasswordAction")}
        </NavLink>
      </p>
    </aside>
  );
}

export function AppShell({ nav, children }: { nav: NavGroup[]; children: ReactNode }) {
  const { t } = useTranslation();
  const { askFirst, signOut, stay } = useSession();
  const [infoOpen, setInfoOpen] = useState(false);
  const { pathname, key } = useLocation();
  const back = useNavigationType() === "POP";
  const main = useRef<HTMLElement>(null);
  useKeepFocus(main);
  const firstPage = useRef(true);
  const heights = useRef(new Map<string, number>());
  // A new page starts at the top, a page you go back to where you left it. Screen readers and the keyboard go along.
  useEffect(() => {
    if (firstPage.current) {
      firstPage.current = false;
      return;
    }
    window.scrollTo(0, (back && heights.current.get(key)) || 0);
    main.current?.focus({ preventScroll: true });
  }, [pathname]); // and not when only a filter in the address changes
  useEffect(() => {
    const remember = () => void heights.current.set(key, window.scrollY);
    window.addEventListener("scroll", remember, { passive: true });
    return () => window.removeEventListener("scroll", remember);
  }, [key]);
  return (
    <div className="min-h-dvh md:flex">
      <a href="#main" className="absolute top-2 left-2 z-20 -translate-y-20 rounded-md bg-surface px-4 py-2.5 font-semibold shadow-card focus:translate-y-0 print:hidden">
        {t("nav.skip")}
      </a>
      <Sidebar nav={nav} onInfo={() => setInfoOpen(true)} />
      <div className="min-w-0 flex-1">
        <InitialPasswordBanner />
        <Standstill />
        <main ref={main} id="main" tabIndex={-1} className="flex max-w-[1240px] flex-col px-4 pt-[22px] pb-7 outline-none md:px-10 md:pt-[34px] md:pb-10 print:max-w-none print:p-0">
          {children}
          <Outcomes />
        </main>
      </div>
      {infoOpen && <InfoDialog onClose={() => setInfoOpen(false)} />}
      {askFirst && (
        <ConfirmDialog title={t("sending.leave.title")} action={t("sending.leave.action")} onConfirm={() => signOut(true)} onClose={stay}>
          {t("sending.leave.text")}
        </ConfirmDialog>
      )}
    </div>
  );
}

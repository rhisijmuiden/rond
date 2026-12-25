import { CircleAlert } from "lucide-react";
import { useEffect, useState, type FormEvent, type InputHTMLAttributes, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ApiError, post } from "../api";
import { brandLogoOnDark, brandName } from "../brand";
import { LanguageSwitch } from "../components/AppShell";
import { Wordmark } from "../components/Wordmark";
import { cx } from "../components/ui";
import { currentLanguage, setPendingLanguage } from "../i18n";
import { useSession } from "../session";

/** The four squares of Microsoft; its brand rules ask for these colours. */
const MicrosoftLogo = () => (
  <svg viewBox="0 0 20 20" className="size-5" aria-hidden>
    <path fill="#F25022" d="M0 0h9.5v9.5H0z" />
    <path fill="#7FBA00" d="M10.5 0H20v9.5h-9.5z" />
    <path fill="#00A4EF" d="M0 10.5h9.5V20H0z" />
    <path fill="#FFB900" d="M10.5 10.5H20V20h-9.5z" />
  </svg>
);

/** Reads ?sso_error=... left by a failed Microsoft sign-in and removes it from the address bar. */
function useSsoError() {
  const [code] = useState(() => new URLSearchParams(window.location.search).get("sso_error"));
  useEffect(() => {
    if (!code) return;
    const url = new URL(window.location.href);
    url.searchParams.delete("sso_error");
    window.history.replaceState(null, "", url);
  }, [code]);
  return code;
}

const Problem = ({ children }: { children: ReactNode }) => (
  <p role="alert" className="flex items-start gap-2.5 rounded-md bg-white/10 px-3.5 py-3 text-white">
    <CircleAlert className="mt-0.5 size-[18px] shrink-0 text-accent" aria-hidden />
    {children}
  </p>
);

const DARK_FIELD = "h-[46px] w-full rounded-md border border-sidebar-fg/60 bg-white/8 px-3 text-base text-white hover:border-sidebar-fg";
const LoginField = ({ label, ...input }: InputHTMLAttributes<HTMLInputElement> & { label: string }) => (
  <label className="flex flex-col gap-1.5 font-semibold text-white">
    {label}
    <input {...input} className={DARK_FIELD} />
  </label>
);

const WHITE_BUTTON = "inline-flex min-h-[54px] items-center justify-center gap-2.5 rounded-md bg-white px-6 text-base font-semibold text-ink transition-colors hover:bg-sidebar-fg disabled:opacity-60";

/** The fallback for when Microsoft is unreachable or not set up yet. */
function LocalLogin({ primary }: { /** The only way in, so it gets the prominent button. */ primary: boolean }) {
  const { t } = useTranslation();
  const { refresh } = useSession();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setProblem(null);
    try {
      await post("/api/auth/login", { username, password });
      // The first administrator was made during the installation, so keep the language this person sees now.
      setPendingLanguage(currentLanguage());
      await refresh();
    } catch (err) {
      const status = err instanceof ApiError ? err.status : 0;
      setProblem(status === 429 ? "tooManyAttempts" : status === 401 || status === 400 ? "wrongPassword" : "offline");
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="flex w-full max-w-sm flex-col gap-4">
      {problem && <Problem>{t(`auth.${problem}`)}</Problem>}
      <LoginField label={t("auth.username")} autoComplete="username" autoCapitalize="none" required autoFocus value={username} onChange={(e) => setUsername(e.target.value)} />
      <LoginField label={t("auth.password")} type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
      <button type="submit" disabled={busy} className={primary ? WHITE_BUTTON : "min-h-[46px] rounded-md border border-sidebar-fg/60 px-6 font-semibold text-white transition-colors hover:bg-white/10 disabled:opacity-60"}>
        {t("auth.signIn")}
      </button>
    </form>
  );
}

export function LoginPage() {
  const { t, i18n } = useTranslation();
  const { sso } = useSession();
  const ssoError = useSsoError();
  const [localOpen, setLocalOpen] = useState(!sso);
  const returnTo = window.location.pathname;
  return (
    <main className="on-dark relative grid min-h-dvh grid-cols-[minmax(0,1fr)] items-center overflow-hidden bg-ink text-white md:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <div className="relative z-10 flex flex-col items-start gap-[26px] px-6 py-9 md:py-14 md:pl-[72px]">
        <Wordmark className="h-[59px] md:h-[85px]" />
        <h1 className="max-w-[16em] text-[min(1.5rem,7.5vw)] leading-[1.3] font-semibold tracking-[-0.02em] md:text-[1.875rem]">{t("auth.tagline")}</h1>
        <p className="max-w-[36em] text-sidebar-fg">{t("auth.intro")}</p>
        {ssoError && <Problem>{t(i18n.exists(`auth.ssoErrors.${ssoError}`) ? `auth.ssoErrors.${ssoError}` : "auth.ssoErrors.generic")}</Problem>}
        {sso && (
          <>
            <a href={`/api/auth/sso/login?returnTo=${encodeURIComponent(returnTo)}`} className={cx(WHITE_BUTTON, "max-md:w-full")}>
              <MicrosoftLogo />
              {sso.label || t("auth.signInMicrosoft")}
            </a>
            <p className="-mt-2 text-small text-sidebar-fg">{t("auth.orgOnly")}</p>
          </>
        )}
        {localOpen && <LocalLogin primary={!sso} />}
        <div className="flex flex-wrap items-center gap-x-6 gap-y-4">
          <img src={brandLogoOnDark} alt={brandName} className="block h-10" />
          <LanguageSwitch onPick={setPendingLanguage} className="w-[150px]" />
          {!localOpen && (
            <button type="button" onClick={() => setLocalOpen(true)} className="min-h-11 rounded-md text-small text-sidebar-fg underline decoration-sidebar-fg/40 underline-offset-4 hover:text-white hover:decoration-white">
              {t("auth.useLocalAccount")}
            </button>
          )}
        </div>
      </div>
      <svg viewBox="0 0 400 400" fill="none" strokeWidth="54" aria-hidden className="pointer-events-none w-[min(112%,760px)] -rotate-90 max-md:absolute max-md:-right-1/2 max-md:-bottom-24 max-md:opacity-30 md:-mr-[120px] md:justify-self-center">
        <circle cx="200" cy="200" r="150" className="stroke-brand-dark/45" />
        <circle cx="200" cy="200" r="150" strokeLinecap="round" strokeDasharray="790 1000" className="ring-draw stroke-accent" />
      </svg>
    </main>
  );
}

import { CircleAlert } from "lucide-react";
import { useEffect, useState, type FormEvent, type InputHTMLAttributes, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { post } from "../api";
import { BrandLogo, LanguageSwitch } from "../components/AppShell";
import { Wordmark } from "../components/Wordmark";
import { cx } from "../components/ui";
import { useErrorText } from "../errors";
import { setPendingLanguage } from "../i18n";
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

/** The page someone wanted to see, without what a failed Microsoft sign-in left in the address: ?sso_error=... */
function wantedPage() {
  const url = new URL(window.location.href);
  url.searchParams.delete("sso_error");
  return url.pathname + url.search;
}

/** Reads that error and removes it from the address bar. */
function useSsoError() {
  const [code] = useState(() => new URLSearchParams(window.location.search).get("sso_error"));
  useEffect(() => {
    if (code) window.history.replaceState(null, "", wantedPage());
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

const WHITE_BUTTON = "inline-flex min-h-[54px] items-center justify-center gap-2.5 rounded-md bg-white px-6 py-2 text-base font-semibold text-ink transition-colors hover:bg-sidebar-fg disabled:opacity-60 aria-busy:opacity-60 forced-colors:border";
const TITLE = "max-w-[16em] text-[min(1.5rem,7.5vw)] leading-[1.3] font-semibold tracking-[-0.02em] md:text-[1.875rem]";

/** The fallback for when Microsoft is unreachable or not set up yet. */
function LocalLogin({ primary }: { /** The only way in, so it gets the prominent button. */ primary: boolean }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const { refresh } = useSession();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [problem, setProblem] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setProblem(null);
    try {
      await post("/api/auth/login", { username, password });
      await refresh();
    } catch (err) {
      setProblem(err);
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="flex w-full max-w-sm flex-col gap-4">
      {!!problem && <Problem>{errorText(problem)}</Problem>}
      <LoginField label={t("auth.username")} autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} required autoFocus value={username} onChange={(e) => setUsername(e.target.value)} />
      <LoginField label={t("auth.password")} type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
      <button type="submit" disabled={busy} className={primary ? WHITE_BUTTON : "min-h-[46px] rounded-md border border-sidebar-fg/60 px-6 font-semibold text-white transition-colors hover:bg-white/10 disabled:opacity-60"}>
        {t("auth.signIn")}
      </button>
    </form>
  );
}

/** Around what there is to say to who is not in: the dark page with the ring. */
const Outside = ({ children }: { children: ReactNode }) => (
  <main className="on-dark relative grid min-h-dvh grid-cols-[minmax(0,1fr)] items-center overflow-hidden bg-ink text-white md:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
    <div className="relative z-10 flex flex-col items-start gap-[26px] px-6 py-9 md:py-14 md:pl-[72px]">
      <Wordmark className="h-[59px] md:h-[85px]" />
      {children}
    </div>
    <svg viewBox="0 0 400 400" fill="none" strokeWidth="54" aria-hidden className="pointer-events-none w-[min(112%,760px)] -rotate-90 max-md:absolute max-md:-right-1/2 max-md:-bottom-24 max-md:opacity-30 md:-mr-[120px] md:justify-self-center">
      <circle cx="200" cy="200" r="150" className="stroke-brand-dark/45" />
      <circle cx="200" cy="200" r="150" strokeLinecap="round" strokeDasharray="790 1000" className="ring-draw stroke-accent" />
    </svg>
  </main>
);

/** In place of everything, for as long as nobody can be let in. */
export function Unreachable({ leaving, onRetry }: { /** Somebody signed out, but the server does not know it yet. Whoever uses this browser next has to know. */ leaving: boolean; onRetry: () => Promise<void> }) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const retry = async () => {
    setBusy(true);
    await onRetry();
    setBusy(false);
  };
  return (
    <Outside>
      <div role="alert" className="space-y-[26px]">
        <h1 className={TITLE}>{t(leaving ? "auth.notSignedOut" : "auth.unreachable")}</h1>
        <p className="max-w-[36em] text-sidebar-fg">{t(leaving ? "auth.notSignedOutText" : "auth.unreachableText")}</p>
      </div>
      <button type="button" aria-busy={busy || undefined} onClick={() => !busy && void retry()} className={WHITE_BUTTON}>
        {t("common.retry")}
      </button>
    </Outside>
  );
}

export function LoginPage() {
  const { t, i18n } = useTranslation();
  const { sso, ended } = useSession();
  const ssoError = useSsoError();
  const [localOpen, setLocalOpen] = useState(!sso);
  return (
    <Outside>
      <h1 className={TITLE}>{t("auth.tagline")}</h1>
      <p className="max-w-[36em] text-sidebar-fg">{t("auth.intro")}</p>
      {ssoError && <Problem>{t(i18n.exists(`auth.ssoErrors.${ssoError}`) ? `auth.ssoErrors.${ssoError}` : "auth.ssoErrors.generic")}</Problem>}
      {ended && !ssoError && <Problem>{t("auth.ended")}</Problem>}
      {sso && (
        <>
          <a href={`/api/auth/sso/login?returnTo=${encodeURIComponent(wantedPage())}`} className={cx(WHITE_BUTTON, "max-md:w-full")}>
            <MicrosoftLogo />
            {sso.label || t("auth.signInMicrosoft")}
          </a>
          <p className="-mt-2 text-small text-sidebar-fg">{t("auth.orgOnly")}</p>
        </>
      )}
      {localOpen && <LocalLogin primary={!sso} />}
      <div className="flex flex-wrap items-center gap-x-6 gap-y-4">
        <BrandLogo className="block h-10" />
        <LanguageSwitch onPick={setPendingLanguage} className="w-[150px]" />
        {!localOpen && (
          <button type="button" onClick={() => setLocalOpen(true)} className="min-h-11 rounded-md text-small text-sidebar-fg underline decoration-sidebar-fg/40 underline-offset-4 hover:text-white hover:decoration-white">
            {t("auth.useLocalAccount")}
          </button>
        )}
      </div>
    </Outside>
  );
}

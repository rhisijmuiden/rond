import { Card, LoadFailed, Loading, PageHeader, Ring, cx, get, hasRole, useSession } from "@rond/ui";
import { ChevronRight } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";

/** The five steps from the plan. Move CURRENT along with every step that is released. */
const STEPS = ["foundation", "tickets", "mailbox", "projects", "software"] as const;
const CURRENT = 0;

const RADIUS = 104;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;
const PART = CIRCUMFERENCE / STEPS.length;
const STROKE = 28;
/** Leaves room for the round ends, so the parts read as pieces of one ring. */
const ARC = PART - STROKE - 9;

function StepsRing() {
  const { t } = useTranslation();
  return (
    <div className="relative mx-auto w-full max-w-56 shrink-0">
      <svg viewBox="0 0 240 240" fill="none" strokeWidth={STROKE} strokeLinecap="round" aria-hidden className="block w-full -rotate-90">
        {STEPS.map((step, i) => (
          <circle
            key={step}
            cx="120"
            cy="120"
            r={RADIUS}
            strokeDasharray={`${ARC} ${CIRCUMFERENCE}`}
            strokeDashoffset={-(i * PART + (PART - ARC) / 2)}
            className={i <= CURRENT ? "ring-draw stroke-accent" : "stroke-sidebar-fg/18"}
          />
        ))}
      </svg>
      <p className="absolute inset-0 grid place-items-center text-center font-display text-lg leading-tight font-bold">
        <span className="max-w-24 text-balance">{t("home.progress", { current: CURRENT + 1, total: STEPS.length })}</span>
      </p>
    </div>
  );
}

function StepsPanel({ wide }: { /** On its own on the page, so the ring and the list fit next to each other. */ wide: boolean }) {
  const { t } = useTranslation();
  return (
    <section className={cx("on-dark grid items-center gap-x-10 gap-y-7 rounded-xl bg-ink p-6 text-white md:p-8", wide && "lg:grid-cols-[17rem_minmax(0,1fr)]")}>
      <StepsRing />
      <div>
        <h2 className="text-[22px] tracking-tight">{t("home.stepsTitle")}</h2>
        <p className="mt-1 text-sidebar-fg">{t("home.stepsIntro")}</p>
        <ol className="mt-5 space-y-3.5">
          {STEPS.map((step, i) => (
            <li key={step} aria-current={i === CURRENT ? "step" : undefined} className="flex gap-3">
              <span aria-hidden className={cx("mt-1 size-3.5 shrink-0 rounded-full border-[3.5px]", i <= CURRENT ? "border-accent" : "border-sidebar-fg/35")} />
              <div className="min-w-0">
                <h3 className="flex flex-wrap items-center gap-x-2.5 gap-y-1 font-semibold">
                  {t(`home.steps.${step}.name`)}
                  {i === CURRENT && <span className="rounded-[6px] bg-white px-2 py-0.5 text-xs text-ink">{t("home.now")}</span>}
                  {i === CURRENT + 1 && <span className="rounded-[6px] bg-white/12 px-2 py-0.5 text-xs">{t("home.next")}</span>}
                </h3>
                <p className="text-[13px] text-sidebar-fg">{t(`home.steps.${step}.text`)}</p>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

const SETUP = [
  { key: "sso", to: "/settings/sign-in" },
  { key: "mail", to: "/settings/mail" },
  { key: "backup", to: "/settings/backup" },
  { key: "people", to: "/people" },
] as const;
type SetupState = Record<(typeof SETUP)[number]["key"], boolean>;

async function loadSetup(myId: number): Promise<SetupState> {
  const [sso, mail, schedule, people] = await Promise.all([
    get<{ enabled: boolean }>("/api/settings/sso"),
    get<{ enabled: boolean; host: string }>("/api/settings/mail"),
    get<{ enabled: boolean; targetIds: number[] }>("/api/backup/schedule"),
    get<{ users: { id: number; roles: string[] }[] }>("/api/users"),
  ]);
  return {
    sso: sso.enabled,
    mail: mail.enabled && !!mail.host,
    backup: schedule.enabled && schedule.targetIds.length > 0,
    people: people.users.some((u) => u.id !== myId && u.roles.length > 0),
  };
}

/** What an administrator still has to set up, read from the settings themselves. */
function SetupCard({ myId }: { myId: number }) {
  const { t } = useTranslation();
  const [state, setState] = useState<SetupState | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => {
    setFailed(false);
    loadSetup(myId).then(setState, () => setFailed(true));
  }, [myId]);
  useEffect(load, [load]);
  const done = state ? SETUP.filter((s) => state[s.key]).length : 0;
  const ready = done === SETUP.length;
  return (
    <Card className="p-5 md:p-[22px]">
      {failed ? (
        <LoadFailed onRetry={load} />
      ) : !state ? (
        <Loading />
      ) : (
        <>
          <header className="flex items-center gap-3.5 pb-4">
            <Ring value={done / SETUP.length} size={52} />
            <div>
              <h2 className="text-lg leading-snug tracking-tight">{t(ready ? "home.setupReady" : "home.setupTitle")}</h2>
              <p className="text-[13px] text-muted">{t("home.setupProgress", { done, total: SETUP.length })}</p>
            </div>
          </header>
          <ul>
            {SETUP.map(({ key, to }) => (
              <li key={key} className="border-t border-line">
                <Link to={to} className="group -mx-2.5 flex items-center gap-3.5 rounded-md px-2.5 py-3 transition-colors hover:bg-surface-2">
                  <Ring value={state[key] ? 1 : 0} size={24} />
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold">{t(`home.setup.${key}.name`)}</span>
                    <span className="block text-[13px] text-muted">{t(`home.setup.${key}.text`)}</span>
                  </span>
                  <span className={cx("text-[13px] font-semibold whitespace-nowrap", state[key] ? "text-muted" : "text-link")}>{t(state[key] ? "home.done" : "home.todo")}</span>
                  <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </Card>
  );
}

export function HomePage() {
  const { t } = useTranslation();
  const { user } = useSession();
  const [name, setName] = useState<string | null>(null);
  useEffect(() => {
    get<{ greetingName: string }>("/api/home").then(
      (home) => setName(home.greetingName),
      () => setName(user?.displayName || user?.username || ""),
    );
  }, [user?.displayName, user?.username]);
  if (!user || name === null) return <Loading />;
  const admin = hasRole(user, "admin");
  return (
    <>
      <PageHeader title={t("home.greeting", { name }).trim()} description={t("home.intro")} />
      {admin ? (
        <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
          <SetupCard myId={user.id} />
          <StepsPanel wide={false} />
        </div>
      ) : (
        <>
          <StepsPanel wide />
          <p className="mt-5 max-w-prose text-muted">{t("home.nothingToDo")}</p>
        </>
      )}
    </>
  );
}

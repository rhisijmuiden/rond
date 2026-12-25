import { Card, Ring, cx, get } from "@rond/ui";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import type { CategoriesAdmin } from "../contract";

const STEPS = [
  { key: "sso", to: "/settings/sign-in" },
  { key: "people", to: "/people" },
  { key: "categories", to: "/settings/categories" },
  { key: "mail", to: "/settings/mail" },
  { key: "backup", to: "/settings/backup" },
] as const;
type Done = Record<(typeof STEPS)[number]["key"], boolean>;

async function whatIsDone(myId: number): Promise<Done> {
  const [sso, mail, schedule, people, { categories }] = await Promise.all([
    get<{ enabled: boolean }>("/api/settings/sso"),
    get<{ enabled: boolean; via: "smtp" | "microsoft"; host: string }>("/api/settings/mail"),
    get<{ enabled: boolean; targetIds: number[] }>("/api/backup/schedule"),
    get<{ users: { id: number; roles: string[]; authProvider: string }[] }>("/api/users"),
    get<CategoriesAdmin>("/api/settings/categories"),
  ]);
  return {
    sso: sso.enabled,
    // The local account of the installation is an administrator as well, but not a colleague.
    people: people.users.some((u) => u.id !== myId && (u.roles.some((r) => r !== "admin") || (u.roles.length > 0 && u.authProvider === "entra"))),
    categories: categories.some((c) => !c.archived && c.fixerIds.length > 0),
    mail: mail.enabled && (mail.via === "microsoft" || !!mail.host),
    backup: schedule.enabled && schedule.targetIds.length > 0,
  };
}

/** What an administrator still has to set up, read from the settings themselves. Gone once everything is done. */
export function Setup({ myId }: { myId: number }) {
  const { t } = useTranslation();
  const [done, setDone] = useState<Done | null>(null);
  useEffect(() => {
    // Only a reminder: when it cannot be loaded, reporting something still works.
    whatIsDone(myId).then(setDone, () => undefined);
  }, [myId]);
  const count = done ? STEPS.filter((s) => done[s.key]).length : 0;
  if (!done || count === STEPS.length) return null;
  return (
    <Card className="mb-8 p-5 md:p-[22px]">
      <header className="flex items-center gap-3.5">
        <Ring value={count / STEPS.length} size={52} />
        <div>
          <h2 className="text-lg leading-snug tracking-tight">{t("setup.title")}</h2>
          <p className="text-small text-muted">{t("setup.progress", { done: count, total: STEPS.length })}</p>
        </div>
      </header>
      <ul className="mt-4 grid gap-2 md:grid-cols-2 xl:grid-cols-5">
        {STEPS.map(({ key, to }) => (
          <li key={key} className={cx("flex", done[key] && "max-md:hidden")}>
            <Link to={to} className="flex flex-1 items-start gap-2.5 rounded-md border border-line p-3 transition-colors hover:border-brand-light">
              <Ring value={done[key] ? 1 : 0} size={20} className="mt-px" />
              <span className="min-w-0">
                <span className={cx("block font-semibold", !done[key] && "text-link")}>{t(`setup.steps.${key}.name`)}</span>
                <span className="block text-small text-muted">{done[key] ? t("setup.done") : t(`setup.steps.${key}.text`)}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}

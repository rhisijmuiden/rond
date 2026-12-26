import { ExternalLink } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Card, LoadFailed, Loading, PageHeader, SettingsCard, Switch, buttonClass } from "../components/ui";
import { UpdatePanel } from "../components/UpdatePanel";
import { useSession } from "../session";
import { useUpdater } from "../updater";

export function UpdatesPage() {
  const { t } = useTranslation();
  const updater = useUpdater();
  const { info, update, busy, setAutoCheck } = updater;
  const { refresh } = useSession();
  if (info === null) return <LoadFailed onRetry={refresh} />;
  if (!info || !update) return <Loading />;
  const repositoryUrl = `https://github.com/${update.settings.repository}`;
  return (
    <>
      <PageHeader title={t("updates.title")} description={t("updates.intro")} />
      <div className="space-y-5">
        <Card className="flex flex-wrap items-center justify-between gap-4 p-5 md:p-[22px]">
          <div>
            <h2 className="text-lg tracking-tight">{t("updates.installed")}</h2>
            <p className="mt-1 font-mono text-2xl font-semibold">v{info.version}</p>
            {info.hostname && (
              <p className="mt-1 text-small text-muted">
                {info.hostname}, {info.os}
              </p>
            )}
          </div>
          <Link to="/changelog" className={buttonClass("secondary")}>
            {t("changelog.title")}
          </Link>
        </Card>
        <SettingsCard title={t("updates.updateTitle")} description={t("updates.updateIntro")}>
          <UpdatePanel updater={updater} />
        </SettingsCard>
        <SettingsCard title={t("updates.autoTitle")} description={t("updates.autoIntro")}>
          <div className="space-y-5">
            <Switch checked={update.settings.autoCheck} disabled={!!busy} onChange={(v) => void setAutoCheck(v)} label={t("updates.autoCheck")} />
            <p className="text-small text-muted">
              {t("updates.source")}{" "}
              <a href={repositoryUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-semibold text-link underline underline-offset-3">
                {update.settings.repository}
                <ExternalLink className="size-3.5" aria-hidden />
              </a>
            </p>
          </div>
        </SettingsCard>
      </div>
    </>
  );
}

import { ArrowUpCircle, RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { formatDateTime } from "../i18n";
import type { Channel } from "../session";
import { useUpdater } from "../updater";
import { Alert, Button, Pill } from "./ui";

const CHANNELS: Channel[] = ["production", "test"];

/** Release channel, state and buttons for administrators; the same in the Info dialog and on the Updates page. */
export function UpdatePanel({ updater }: { updater: ReturnType<typeof useUpdater> }) {
  const { t, i18n } = useTranslation();
  const { info, update, busy, error, check, setChannel, install } = updater;
  if (!update) return null;
  const { lastCheck, settings, state } = update;
  const available = !!lastCheck?.available;
  return (
    <div className="space-y-5">
      <div role="group" aria-labelledby="update-channel">
        <h3 id="update-channel" className="mb-2 font-semibold">
          {t("updates.channel")}
        </h3>
        <div className="flex flex-wrap gap-2.5">
          {CHANNELS.map((c) => (
            <Pill key={c} on={settings.channel === c} disabled={!!busy} onClick={() => settings.channel !== c && void setChannel(c)}>
              {t(`updates.channels.${c}`)}
            </Pill>
          ))}
        </div>
        <p className="mt-2 text-small text-muted">{t(`updates.channelHints.${settings.channel}`)}</p>
      </div>

      {busy === "install" ? (
        <Alert tone="brand">{t("updates.installing")}</Alert>
      ) : (
        <>
          {error && <Alert tone="bad">{error}</Alert>}
          {!error && state?.status === "failed" && <Alert tone="bad">{t("updates.lastFailed", { reason: t(`errors.${state.error}`, { defaultValue: state.error, unit: `${info?.app.id}-update-*` }) })}</Alert>}
          {!error && lastCheck && (
            <Alert tone={available ? "brand" : "ok"}>
              <p className="font-semibold">{available ? t(lastCheck.isDowngrade ? "updates.downgrade" : "updates.available", { version: lastCheck.latest }) : t("updates.upToDate")}</p>
              <p className="text-small">{t("updates.checkedAt", { time: formatDateTime(lastCheck.checkedAt, i18n.language) })}</p>
              {available && !lastCheck.canApply && <p className="mt-1 text-small">{t("updates.developmentBuild")}</p>}
            </Alert>
          )}
        </>
      )}

      <div className="flex flex-wrap gap-2.5">
        {available && lastCheck.canApply && (
          <Button icon={<ArrowUpCircle className="size-4" aria-hidden />} loading={busy === "install"} disabled={!!busy} onClick={() => void install()}>
            {t("updates.install")}
          </Button>
        )}
        <Button variant={available ? "secondary" : "primary"} icon={<RefreshCw className="size-4" aria-hidden />} loading={busy === "check" || busy === "settings"} disabled={!!busy} onClick={() => void check()}>
          {t("updates.check")}
        </Button>
      </div>
    </div>
  );
}

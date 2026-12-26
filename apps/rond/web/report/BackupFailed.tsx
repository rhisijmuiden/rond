import { Alert, formatDateTime, useLive } from "@rond/ui";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";

/** The last planned backup went wrong. The mail about it is tried only once, and not everybody has that set up. */
export function BackupFailed() {
  const { t, i18n } = useTranslation();
  const { data } = useLive<{ failedAt: string | null }>("/api/backup/schedule");
  if (!data?.failedAt) return null;
  return (
    <Alert tone="warn" className="mb-6">
      <p className="font-semibold">{t("backupFailed.title", { time: formatDateTime(data.failedAt, i18n.language) })}</p>
      <Link to="/settings/backup" className="font-semibold underline underline-offset-3">
        {t("backupFailed.look")}
      </Link>
    </Alert>
  );
}

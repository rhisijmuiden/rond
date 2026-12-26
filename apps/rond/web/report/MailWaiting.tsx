import { Alert, useLive } from "@rond/ui";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import type { WaitingMail } from "../contract";

/** Mail that does not go out. Without this only the log says so, and nobody notices that reporters hear nothing any more. */
export function MailWaiting() {
  const { t } = useTranslation();
  const { data } = useLive<WaitingMail>("/api/settings/mail/waiting");
  if (!data?.waiting && !data?.error) return null;
  return (
    <Alert tone="warn" className="mb-6">
      <p className="font-semibold">{data.waiting ? t("mailWaiting.title", { count: data.waiting }) : t("mailWaiting.gaveUp")}</p>
      {data.error && <p>{t(`errors.${data.error}`, data.error)}</p>}
      <Link to="/settings/mail" className="font-semibold underline underline-offset-3">
        {t("mailWaiting.look")}
      </Link>
    </Alert>
  );
}

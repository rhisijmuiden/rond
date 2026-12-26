import { Alert, formatMoment, useLive } from "@rond/ui";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import type { Mailbox } from "../contract";
import { waitsTooLong } from "../mailbox/Status";

/** Mail that does not come in, or that waits for an administrator. Rond mails about it as well, but not everybody has that set up. */
export function MailboxNews() {
  const { t, i18n } = useTranslation();
  const { data } = useLive<Mailbox>("/api/settings/mailbox");
  if (!data) return null;
  const { state, off, failingSince, check } = data;
  const stopped = off && off !== "never" && off !== "byHand";
  const trouble =
    state === "failing" ? t("mailbox.news.failing", { time: failingSince && formatMoment(failingSince, i18n.language) }) : waitsTooLong(data) ? t("mailbox.news.waiting") : stopped && t(`mailbox.offs.${off}.title`);
  if (!trouble && check === 0) return null;
  return (
    <Alert tone="warn" className="mb-6">
      {trouble && <p className="font-semibold">{trouble}</p>}
      {check > 0 && <p className="font-semibold">{t("mailbox.news.check", { count: check })}</p>}
      <Link to="/settings/mailbox" className="font-semibold underline underline-offset-3">
        {t("mailbox.news.look")}
      </Link>
    </Alert>
  );
}

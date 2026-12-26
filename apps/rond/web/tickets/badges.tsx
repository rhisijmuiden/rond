import { NavCount, useLive } from "@rond/ui";
import { useTranslation } from "react-i18next";
import type { Counts } from "../contract";

const useCounts = () => useLive<Counts>("/api/tickets/counts").data;

/** Behind "Report" in the menu: answers you have not read yet. */
export function AnswersBadge() {
  const { t } = useTranslation();
  const count = useCounts()?.mineUnread ?? 0;
  return <NavCount news value={count} label={t("app.answers", { count })} />;
}

/** Behind "Tickets" in the menu: how many are open. It lights up when there is news in one of yours. */
export function OpenBadge() {
  const { t } = useTranslation();
  const { open = 0, assignedUnread = 0 } = useCounts() ?? {};
  const label = [t("app.open", { count: open }), assignedUnread > 0 && t("app.news", { count: assignedUnread })].filter(Boolean).join(", ");
  return <NavCount news={assignedUnread > 0} value={open} label={label} />;
}

/** Behind "Mailbox" in the menu: mails that wait for an administrator. */
export function MailBadge() {
  const { t } = useTranslation();
  const count = useCounts()?.mailCheck ?? 0;
  return <NavCount news value={count} label={t("mailbox.news.check", { count })} />;
}

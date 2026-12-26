import { PageHeader, hasRole, useSession } from "@rond/ui";
import { useTranslation } from "react-i18next";
import { BackupFailed } from "../report/BackupFailed";
import { Coming } from "../report/Coming";
import { MailWaiting } from "../report/MailWaiting";
import { MailboxNews } from "../report/MailboxNews";
import { Answered, MyReports } from "../report/MyReports";
import { ReportForm } from "../report/ReportForm";
import { Setup } from "../report/Setup";

/** The start page for everyone: report something, and see what became of earlier reports. */
export function ReportPage() {
  const { t } = useTranslation();
  const { user } = useSession();
  return (
    <>
      {hasRole(user, "admin") && (
        <>
          <MailWaiting />
          <MailboxNews />
          <BackupFailed />
          <Setup myId={user!.id} />
        </>
      )}
      <PageHeader title={t("report.title")} description={t("report.intro")} />
      <Answered />
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
        <ReportForm />
        <MyReports />
      </div>
      <Coming />
    </>
  );
}

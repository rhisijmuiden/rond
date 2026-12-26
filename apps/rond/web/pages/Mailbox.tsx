import { LoadFailed, Loading, PageHeader, useLive } from "@rond/ui";
import { useTranslation } from "react-i18next";
import type { Mailbox } from "../contract";
import { Piles } from "../mailbox/Piles";
import { Off, STATUS, Status, URL } from "../mailbox/Status";
import { About, Choices, Permission } from "../mailbox/TurnOn";

/** The mailbox that people can mail to: whether that works, which mails wait for an administrator, and how somebody turns it on. */
export function MailboxPage() {
  const { t } = useTranslation();
  const { data: mailbox, error, refresh } = useLive<Mailbox>(URL);
  const on = !!mailbox && mailbox.state !== "off";
  const possible = !!mailbox?.address && mailbox.domains.length > 0;
  return (
    <>
      <PageHeader title={t("mailbox.title")} description={mailbox && t(on && mailbox.address ? "mailbox.introOn" : "mailbox.introOff", { address: mailbox.address })} />
      {!mailbox ? (
        error ? (
          <LoadFailed onRetry={refresh} />
        ) : (
          <Loading />
        )
      ) : (
        <div className="flex flex-col gap-5">
          <div id={STATUS} tabIndex={-1} className="outline-none empty:hidden">
            {on ? <Status mailbox={mailbox} /> : <Off mailbox={mailbox} />}
          </div>
          {on && <Permission mailbox={mailbox} />}
          {mailbox.check + mailbox.other > 0 && <Piles mailbox={mailbox} />}
          {!on && possible && (
            <>
              <About mailbox={mailbox} />
              <Permission mailbox={mailbox} />
            </>
          )}
          {/* A new one when it was turned on or off: what was picked is saved by then. */}
          {(on || possible) && <Choices key={String(on)} on={on} />}
        </div>
      )}
    </>
  );
}

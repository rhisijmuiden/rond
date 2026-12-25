import { ExternalLink } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { ApiError, get } from "../api";
import { Alert, Button, CopyValue, Field, Input, Loading, SettingsCard, buttonClass } from "../components/ui";
import { useErrorText } from "../errors";
import { otherMailboxCommand, permissionCommands } from "../powershell";
import { useSession } from "../session";

interface App {
  clientId: string;
  objectId: string | null;
  everyMailbox: boolean;
}

/** Errors that somebody solves on the page about signing in with Microsoft. */
const SIGN_IN = ["mail_needs_app", "mail_app_secret", "mail_app_unknown"];
/** As Windows is delivered, it runs no scripts and so loads no module. The first line changes that for this one window. */
const INSTALL = "Set-ExecutionPolicy RemoteSigned -Scope Process -Force\nInstall-Module ExchangeOnlineManagement -Scope CurrentUser";
const INSTALL_HELP = "https://learn.microsoft.com/powershell/exchange/exchange-online-powershell-v2";
const DETAILS = "rounded-md border border-line px-4 py-3";

/**
 * Microsoft has no page for a permission for one mailbox, so these are commands, filled in as far as possible. It takes
 * hours before they count, so when something is not saved yet, the page says when to do that.
 */
export function MailPermission({ mailbox, saveWhen }: { mailbox: string; saveWhen: "now" | "later" | null }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const name = useSession().info!.app.name;
  const [app, setApp] = useState<App | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [typedId, setTypedId] = useState("");
  const load = useCallback(() => {
    setError(null);
    get<App>("/api/settings/mail/microsoft").then(setApp, setError);
  }, []);
  useEffect(load, [load]);

  const objectId = app?.objectId ?? typedId.trim();
  return (
    <SettingsCard title={t("mail.permission")} description={t("mail.permissionIntro")}>
      {error ? (
        <div className="space-y-4">
          <Alert tone="warn">{errorText(error)}</Alert>
          {saveWhen && <p>{t(`mail.save.${saveWhen}`)}</p>}
          {error instanceof ApiError && SIGN_IN.includes(error.code) ? (
            <Link to="/settings/sign-in" className={buttonClass("secondary")}>
              {t("mail.toSignIn")}
            </Link>
          ) : (
            <Button variant="secondary" onClick={load}>
              {t("common.retry")}
            </Button>
          )}
        </div>
      ) : !app ? (
        <Loading />
      ) : (
        <div className="space-y-5">
          {app.everyMailbox && <Alert tone="warn">{t("mail.everyMailbox")}</Alert>}
          {!app.objectId && (
            <Field label={t("mail.objectId")} hint={t("mail.objectIdHint")}>
              {(f) => <Input {...f} className="font-mono pointer-fine:text-small!" spellCheck={false} value={typedId} onChange={(e) => setTypedId(e.target.value)} placeholder="00000000-0000-0000-0000-000000000000" />}
            </Field>
          )}
          {!mailbox.includes("@") ? (
            <Alert>{t("mail.mailboxFirst")}</Alert>
          ) : (
            objectId && (
              <>
                <ol className="list-decimal space-y-5 pl-5 marker:font-semibold">
                  <li className="space-y-2">
                    <p>{t("mail.steps.install")}</p>
                    <CopyValue value={INSTALL} label="Install-Module" />
                    <p>
                      <a href={INSTALL_HELP} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-semibold text-link underline underline-offset-3">
                        {t("mail.steps.installHelp")}
                        <ExternalLink className="size-3.5" aria-hidden />
                      </a>
                    </p>
                  </li>
                  <li className="space-y-2">
                    <p>{t("mail.steps.run")}</p>
                    <CopyValue value={permissionCommands(name, app.clientId, objectId, mailbox)} label={t("mail.commands")} />
                  </li>
                  <li>
                    {t(app.everyMailbox ? "mail.steps.remove" : "mail.steps.wait")} {saveWhen && t(`mail.save.${saveWhen}`)}
                  </li>
                </ol>
                <details className={DETAILS}>
                  <summary className="font-semibold">{t("mail.trouble")}</summary>
                  <ul className="my-2 list-disc space-y-2 pl-5">
                    <li>{t("mail.troubles.scripts")}</li>
                    <li>{t("mail.troubles.unknown")}</li>
                    <li>{t("mail.troubles.customization")}</li>
                    <li>{t("mail.troubles.scope")}</li>
                  </ul>
                  <CopyValue value={otherMailboxCommand(name, app.clientId, mailbox)} label="Set-ManagementScope" />
                </details>
              </>
            )
          )}
          {!app.everyMailbox && (
            <details className={DETAILS}>
              <summary className="font-semibold">{t("mail.quick")}</summary>
              <div className="mt-2 space-y-3">
                <p>{t("mail.quickText")}</p>
                <Alert tone="warn">{t("mail.quickWarning")}</Alert>
              </div>
            </details>
          )}
        </div>
      )}
    </SettingsCard>
  );
}

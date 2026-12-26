import { ExternalLink } from "lucide-react";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { ApiError, get } from "../api";
import { Alert, Button, CopyValue, Field, Input, Loading, More, SettingsCard, buttonClass } from "../components/ui";
import { useErrorText } from "../errors";
import { permissionCommands, removeCommands } from "../powershell";

interface App {
  clientId: string;
  objectId: string | null;
  everyMailbox: boolean;
}

/** Errors that somebody solves on the page about signing in with Microsoft. */
const SIGN_IN = ["mail_needs_app", "mail_app_secret", "mail_app_unknown"];
/** As Windows is delivered, it runs no scripts and so loads no module. The first line changes that for this one window. */
const INSTALL = "Set-ExecutionPolicy RemoteSigned -Scope Process -Force\nInstall-Module ExchangeOnlineManagement -Scope CurrentUser -Force";
const INSTALL_HELP = "https://learn.microsoft.com/powershell/exchange/exchange-online-powershell-v2";

/** Asks Microsoft about the app that everyone signs in with. */
export function MicrosoftApp({ onRefusal, children }: { /** What to say as well when Microsoft does not let this app in. */ onRefusal?: ReactNode; children: (app: App) => ReactNode }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const [app, setApp] = useState<App | null>(null);
  const [error, setError] = useState<unknown>(null);
  const load = useCallback(() => {
    setError(null);
    get<App>("/api/settings/mail/microsoft").then(setApp, setError);
  }, []);
  useEffect(load, [load]);

  if (error)
    return (
      <div className="space-y-4">
        <Alert tone="warn">{errorText(error)}</Alert>
        {onRefusal}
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
    );
  return app ? <div className="space-y-5">{children(app)}</div> : <Loading />;
}

/** Microsoft has no page for a permission for one mailbox, so these are commands, filled in as far as possible. */
export function PermissionSteps({ app, mailbox, reads, children }: { app: App; mailbox: string; /** It does not only send. */ reads: boolean; /** The last step: what it looks like when it is right, and what to do then. */ children: ReactNode }) {
  const { t, i18n } = useTranslation();
  const name: string = i18n.options.interpolation!.defaultVariables!.app; // as in the texts: what the server tells can get lost on its way
  const [typedId, setTypedId] = useState("");
  const objectId = app.objectId ?? typedId.trim();
  return (
    <>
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
            <ol className="list-decimal space-y-5 pl-5 [overflow-wrap:anywhere] marker:font-semibold">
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
                <CopyValue value={permissionCommands(name, app.clientId, objectId, mailbox, reads)} label={t("mail.commands")} />
              </li>
              <li>{children}</li>
            </ol>
            <More title={t("mail.trouble")}>
              <ul className="mb-3 list-disc space-y-2 pl-5">
                {(["scripts", "version", "unknown", "customization", "organisation", "scope", "startOver"] as const).map((trouble) => (
                  <li key={trouble}>{t(`mail.troubles.${trouble}`)}</li>
                ))}
              </ul>
              <CopyValue value={removeCommands(name, app.clientId)} label={t("mail.removal")} />
            </More>
          </>
        )
      )}
    </>
  );
}

/** It takes hours before the permission counts, so when something is not saved yet, the page says when to do that. */
export function MailPermission({ mailbox, reads, saveWhen }: { mailbox: string; /** People can mail to it as well. */ reads: boolean; saveWhen: "now" | "later" | null }) {
  const { t } = useTranslation();
  const save = saveWhen && t(`mail.save.${saveWhen}`);
  return (
    <SettingsCard title={t("mail.permission")} description={t("mail.permissionIntro")}>
      <MicrosoftApp onRefusal={save && <p>{save}</p>}>
        {(app) => (
          <>
            {app.everyMailbox && <Alert tone="warn">{t("mail.everyMailbox")}</Alert>}
            <PermissionSteps app={app} mailbox={mailbox} reads={reads}>
              {t(app.everyMailbox ? "mail.steps.remove" : "mail.steps.wait")} {save && <span>{save}</span>}
            </PermissionSteps>
            {!app.everyMailbox && (
              <More title={t("mail.quick")}>
                <p className="mb-3">{t("mail.quickText")}</p>
                <Alert tone="warn">{t("mail.quickWarning")}</Alert>
              </More>
            )}
          </>
        )}
      </MicrosoftApp>
    </SettingsCard>
  );
}

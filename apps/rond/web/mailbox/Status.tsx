import { Alert, At, Button, ConfirmDialog, SettingsCard, formatMoment, post, refreshLive, setLive, useErrorText } from "@rond/ui";
import { Power, RefreshCw } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import type { Mailbox } from "../contract";
import { TicketLink } from "../tickets/parts";
import { Why } from "./Why";

export const URL = "/api/settings/mailbox";
/** Goes around how it stands: see `showSwitched`. */
export const STATUS = "mailbox-status";

/** Reading was turned on or off. The button for that is gone now, so the page goes on with how it stands. */
export function showSwitched(mailbox: Mailbox) {
  setLive(URL, mailbox);
  void refreshLive("/api/", URL);
  requestAnimationFrame(() => document.getElementById(STATUS)?.focus());
}

/** Microsoft needs two hours at most. After that it does not come by itself any more. */
export const waitsTooLong = ({ state, startAt }: Mailbox) => state === "waiting" && Date.now() - Date.parse(startAt!) > 2 * 60 * 60_000;

/** Reading is off. Says why when that is not how it began, and what has to come first when it cannot be turned on. */
export function Off({ mailbox: { off, address, domains } }: { mailbox: Mailbox }) {
  const { t } = useTranslation();
  const why = off !== "never" && off;
  const first = !address ? "mailbox_needs_microsoft" : domains.length === 0 ? "mailbox_needs_domain" : off === "tooWide" && "mailbox_too_wide";
  if (!why && !first) return null;
  return (
    <Alert tone={why === "byHand" && !first ? "info" : "warn"}>
      {why && <p className="font-semibold">{t(`mailbox.offs.${why}.title`)}</p>}
      {first ? <Why error={first} /> : why !== "byHand" && <p>{t(`mailbox.offs.${why}.text`, { address })}</p>}
      {why && why !== "restored" && <p>{t("mailbox.missed")}</p>}
    </Alert>
  );
}

const Fact = ({ label, children }: { label: string; children: ReactNode }) => (
  <div>
    <dt className="text-small text-muted">{label}</dt>
    <dd className="font-semibold [overflow-wrap:anywhere]">{children}</dd>
  </div>
);

/** Reading is on: how that goes, and what somebody can do about it. */
export function Status({ mailbox }: { mailbox: Mailbox }) {
  const { t, i18n } = useTranslation();
  const errorText = useErrorText();
  const [busy, setBusy] = useState(false);
  /** What came of it when somebody had Rond look. */
  const [looked, setLooked] = useState<{ text: string; failed?: boolean } | null>(null);
  const [stopping, setStopping] = useState(false);
  const { address, nextAt, lastOkAt, failingSince, lastMail, startAt, inbox } = mailbox;
  // Without an address somebody turned sending off. Rond only notices that when it looks again.
  const { state, error } = address ? mailbox : { state: "failing", error: "mailbox_needs_microsoft" };
  const time = (iso: string) => formatMoment(iso, i18n.language);
  const next = nextAt && t("mailbox.next", { time: time(nextAt) });
  const refused = error === "mailbox_denied";
  const tooLong = waitsTooLong(mailbox);

  const look = async () => {
    setBusy(true);
    setLooked(null);
    try {
      const now = await post<Mailbox>(`${URL}/look`);
      setLive(URL, now);
      void refreshLive("/api/", URL);
      setLooked({ text: t(now.error ? "mailbox.lookedNot" : "mailbox.looked") });
    } catch (e) {
      setLooked({ text: errorText(e), failed: true });
    }
    setBusy(false);
  };

  return (
    <>
      <SettingsCard
        title={t(state === "ok" ? "mailbox.works" : state === "waiting" ? "mailbox.waiting" : "mailbox.failing", { address })}
        description={state === "failing" && failingSince && t("mailbox.failingSince", { time: time(failingSince) })}
      >
        <div className="space-y-5">
          {state === "failing" ? (
            <Alert tone="bad">
              <Why error={error} />
              <p className="mt-1.5">
                {t("mailbox.safe")} {next}
              </p>
            </Alert>
          ) : state === "waiting" && (!error || refused) ? (
            <Alert tone={tooLong ? "warn" : "info"}>
              {t(tooLong ? "mailbox.waitingLong" : "mailbox.waitingText")} {next}
            </Alert>
          ) : (
            error && (
              <Alert tone="warn">
                <p className="font-semibold">{t("mailbox.hiccup")}</p>
                <Why error={error} />
                {next && <p>{next}</p>}
              </Alert>
            )
          )}
          <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
            {lastOkAt && (
              <Fact label={t("mailbox.lastLook")}>
                <At iso={lastOkAt} />
              </Fact>
            )}
            {lastOkAt && (
              <Fact label={t("mailbox.lastMail")}>
                {lastMail ? (
                  <>
                    <At iso={lastMail.at} />
                    {lastMail.ticketId && (
                      <>
                        {", "}
                        <TicketLink ticket={lastMail.ticketId} className="text-link underline underline-offset-3">
                          {t("mailbox.ticket", { id: lastMail.ticketId })}
                        </TicketLink>
                      </>
                    )}
                  </>
                ) : (
                  t("mailbox.noMail")
                )}
              </Fact>
            )}
            {startAt && (
              <Fact label={t("mailbox.since")}>
                <At iso={startAt} />
              </Fact>
            )}
            {inbox !== null && <Fact label={t("mailbox.inboxThen")}>{t("mailbox.mails", { count: inbox })}</Fact>}
          </dl>
          {state === "ok" && !lastMail && <p className="[overflow-wrap:anywhere]">{t("mailbox.tryIt", { address })}</p>}
          {state === "ok" && mailbox.othersClosed === null && <Alert tone="warn">{t("mailbox.othersUnknown")}</Alert>}
          {address && !mailbox.alerts && (
            <Alert tone="warn">
              {t("mailbox.noAlerts")}{" "}
              <Link to="/settings/mail" className="font-semibold underline underline-offset-3">
                {t("mailbox.toMail")}
              </Link>
            </Alert>
          )}
          <div>
            <div className="flex flex-wrap gap-2.5">
              <Button variant="secondary" loading={busy} icon={<RefreshCw className="size-4" aria-hidden />} onClick={() => void look()}>
                {t("mailbox.look")}
              </Button>
              <Button variant="ghost" icon={<Power className="size-4" aria-hidden />} onClick={() => setStopping(true)}>
                {t("mailbox.turnOff")}
              </Button>
            </div>
            <div role="status" className="text-small *:mt-2.5">
              {looked && <p className={looked.failed ? "font-semibold text-bad" : "text-muted"}>{looked.text}</p>}
            </div>
            {refused && <p className="mt-2.5 text-small text-muted">{t("mailbox.lookLater")}</p>}
          </div>
        </div>
      </SettingsCard>
      {stopping && (
        <ConfirmDialog title={t("mailbox.turnOff")} action={t("mailbox.turnOff")} onClose={() => setStopping(false)} onConfirm={async () => showSwitched(await post<Mailbox>(`${URL}/off`))}>
          {t("mailbox.turnOffText")}
        </ConfirmDialog>
      )}
    </>
  );
}

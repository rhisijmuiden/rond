import { Alert, Button, Field, ListInput, MicrosoftApp, More, PermissionSteps, SaveBar, Select, SettingsCard, post, refreshLive, useLive, useSettingsForm } from "@rond/ui";
import { Power } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Category, Mailbox } from "../contract";
import { useNameOf } from "../tickets/parts";
import { URL, showSwitched, waitsTooLong } from "./Status";
import { Why } from "./Why";

/** What somebody has to know before Rond reads a mailbox. */
export function About({ mailbox: { address, domains, off } }: { mailbox: Mailbox }) {
  const { t, i18n } = useTranslation();
  const colleagues = new Intl.ListFormat(i18n.language, { type: "disjunction" }).format(domains.map((domain) => `@${domain}`));
  return (
    <SettingsCard title={t("mailbox.about")} description={t("mailbox.aboutIntro", { address })}>
      <ul className="list-disc space-y-2.5 pl-5 [overflow-wrap:anywhere] marker:text-muted">
        {/* After a restore it goes on where the backup was, and the page says that already. */}
        {["reads", "inbox", "colleagues", off !== "restored" && "from", "secret"].map((fact) => fact && <li key={fact}>{t(`mailbox.facts.${fact}`, { domains: colleagues })}</li>)}
      </ul>
    </SettingsCard>
  );
}

/** The commands that let Rond in. Folded when somebody has done that before: they are only needed again when it does not work. */
export function Permission({ mailbox }: { mailbox: Mailbox }) {
  const { t } = useTranslation();
  const { address, state, off, error } = mailbox;
  if (!address || state === "ok" || (state === "failing" && error !== "mailbox_denied")) return null;
  const steps = (
    <MicrosoftApp>
      {(app) => (
        <PermissionSteps app={app} mailbox={address} reads>
          {t(state === "off" ? "mailbox.permissionDone" : "mailbox.permissionWait")}
        </PermissionSteps>
      )}
    </MicrosoftApp>
  );
  const known = (state === "waiting" && !waitsTooLong(mailbox)) || off === "byHand" || off === "restored" || off === "movedBack";
  return (
    <SettingsCard title={t("mailbox.permission")} description={t("mailbox.permissionIntro", { address })}>
      {known ? <More title={t("mailbox.permissionAgain")}>{steps}</More> : steps}
    </SettingsCard>
  );
}

/** Where mail goes, and which addresses are ours. As long as reading is off, this goes along with turning it on. */
export function Choices({ on }: { on: boolean }) {
  const { t } = useTranslation();
  const nameOf = useNameOf();
  const form = useSettingsForm<Mailbox>(URL, { onSaved: () => refreshLive("/api/") });
  const categories = useLive<{ categories: Category[] }>("/api/categories").data?.categories;
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const select = useRef<HTMLSelectElement>(null);
  const addresses = useRef<HTMLInputElement>(null);
  const { draft, change } = form;
  if (!draft || !categories) return form.placeholder;
  const category = categories.find((c) => c.id === draft.categoryId);
  const whole = draft.own.every((address) => /^[^@]+@[^@]+\.[^@]+$/.test(address));
  /** The server only says that something is not right, and not where. */
  const isRight = () => {
    setTried(true);
    if (!category) select.current?.focus();
    else if (!whole) addresses.current?.focus();
    return !!category && whole;
  };
  const turnOn = async () => {
    if (!isRight()) return;
    setBusy(true);
    setError(null);
    try {
      showSwitched(await post<Mailbox>(`${URL}/on`, { categoryId: draft.categoryId, own: draft.own }));
    } catch (e) {
      setError(e);
    }
    setBusy(false);
  };
  return (
    <>
      <SettingsCard title={t(on ? "mailbox.newReports" : "mailbox.turnOn")} description={t(on ? "mailbox.newReportsIntro" : "mailbox.turnOnIntro")}>
        <div className="space-y-5">
          <Field label={t("mailbox.category")} error={tried && !category && t("mailbox.needCategory")}>
            {(f) => (
              <Select {...f} ref={select} value={category?.id ?? ""} onChange={(e) => change({ categoryId: Number(e.target.value) })}>
                <option value="" disabled>
                  {t("report.pick")}
                </option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {nameOf(c.name)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label={t("mailbox.own")} hint={`${t("mailbox.ownHint")} ${t("mail.alertRecipientsHint")}`} error={tried && !whole && t("mailbox.wholeAddresses")} optional>
            {(f) => <ListInput {...f} ref={addresses} inputMode="email" values={draft.own} onValues={(own) => change({ own })} placeholder="help@example.com" />}
          </Field>
          {!!error && (
            <Alert tone="bad">
              <Why error={error} />
            </Alert>
          )}
          {!on && (
            <Button loading={busy} icon={<Power className="size-4" aria-hidden />} onClick={() => void turnOn()}>
              {t("mailbox.turnOn")}
            </Button>
          )}
        </div>
      </SettingsCard>
      {/* Only when there is something to save: this page is mostly read, and the mails that wait stand on it. */}
      {on && (form.dirty || form.result) && <SaveBar form={{ ...form, save: async () => void (isRight() && (await form.save())) }} />}
    </>
  );
}

import { Alert, Button, Field, ListInput, MicrosoftApp, More, PermissionSteps, SaveBar, Select, SettingsCard, post, refreshLive, useLive, useSettingsForm } from "@rond/ui";
import { Power } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Category, Mailbox } from "../contract";
import { useNameOf } from "../tickets/parts";
import { URL, showSwitched } from "./Status";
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
export function Permission({ mailbox: { address, state, off, error } }: { mailbox: Mailbox }) {
  const { t } = useTranslation();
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
  const known = state === "waiting" || off === "byHand" || off === "restored";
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
  const { draft, change } = form;
  if (!draft || !categories) return form.placeholder;
  const category = categories.find((c) => c.id === draft.categoryId);
  const turnOn = async () => {
    setTried(true);
    if (!category) return select.current?.focus();
    setBusy(true);
    setError(null);
    try {
      showSwitched(await post<Mailbox>(`${URL}/on`, { categoryId: category.id, own: draft.own }));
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
          <Field label={t("mailbox.own")} hint={`${t("mailbox.ownHint")} ${t("mail.alertRecipientsHint")}`} optional>
            {(f) => <ListInput {...f} inputMode="email" values={draft.own} onValues={(own) => change({ own })} placeholder="help@example.com" />}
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
      {on && (form.dirty || form.result) && <SaveBar form={form} />}
    </>
  );
}

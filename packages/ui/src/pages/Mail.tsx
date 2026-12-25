import { PlugZap, Send } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { post } from "../api";
import { Alert, Button, CodeArea, Field, Input, ListInput, PageHeader, Select, SettingsCard, Switch } from "../components/ui";
import { SaveBar, useSettingsForm } from "../settings";

interface MailConfig {
  enabled: boolean;
  host: string;
  port: number;
  security: "starttls" | "tls" | "none";
  minTlsVersion: "TLSv1.2" | "TLSv1.3";
  verifyCertificate: boolean;
  auth: { method: "none" | "password" | "oauth2"; username: string; password: string; oauth2ClientId: string; oauth2ClientSecret: string; oauth2RefreshToken: string; oauth2TokenUrl: string };
  fromName: string;
  fromAddress: string;
  replyTo: string;
  dkim: { enabled: boolean; domain: string; selector: string; privateKey: string };
  alertRecipients: string[];
}

const PORT = { starttls: 587, tls: 465, none: 25 };

export function MailPage() {
  const { t } = useTranslation();
  const form = useSettingsForm<MailConfig>("/api/settings/mail");
  const { draft: cfg, change, busy, run, payload } = form;
  const [testTo, setTestTo] = useState("");
  const header = <PageHeader title={t("mail.title")} description={t("mail.intro")} />;
  if (!cfg)
    return (
      <>
        {header}
        {form.placeholder}
      </>
    );

  const { auth, dkim } = cfg;
  const changeAuth = (patch: Partial<MailConfig["auth"]>) => change({ auth: { ...auth, ...patch } });
  const changeDkim = (patch: Partial<MailConfig["dkim"]>) => change({ dkim: { ...dkim, ...patch } });
  const call = (name: string, url: string, body: object, success: string) =>
    run(name, async () => {
      const r = await post<{ ok: boolean; error?: string }>(url, body);
      // A code of our own, or else what the mail server said.
      return r.ok ? { tone: "ok", text: success } : { tone: "bad", text: t([`errors.${r.error}`, "mail.failed"], { reason: r.error ?? "" }) };
    });
  const verify = () => call("verify", "/api/settings/mail/verify", { config: payload() }, t("mail.verifyOk"));
  const sendTest = () => call("test", "/api/settings/mail/test", { to: testTo.trim(), config: payload() }, t("mail.testSent", { address: testTo.trim() }));

  return (
    <>
      {header}
      <div className="space-y-5">
        <SettingsCard title={t("mail.server")} description={t("mail.serverIntro")}>
          <div className="space-y-5">
            <Switch checked={cfg.enabled} onChange={(enabled) => change({ enabled })} label={t("mail.enabled")} />
            <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_9rem]">
              <Field label={t("mail.host")}>
                {(f) => <Input {...f} spellCheck={false} autoCapitalize="none" value={cfg.host} onChange={(e) => change({ host: e.target.value })} placeholder="smtp.example.com" />}
              </Field>
              <Field label={t("mail.port")}>{(f) => <Input {...f} type="number" min={1} max={65535} value={cfg.port} onChange={(e) => change({ port: Number(e.target.value) })} />}</Field>
            </div>
            <Field label={t("mail.security")}>
              {(f) => (
                <Select {...f} value={cfg.security} onChange={(e) => change({ security: e.target.value as MailConfig["security"], port: PORT[e.target.value as MailConfig["security"]] })}>
                  {(["starttls", "tls", "none"] as const).map((s) => (
                    <option key={s} value={s}>
                      {t(`mail.securities.${s}`)}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            {cfg.security === "none" && <Alert tone="warn">{t("mail.unencrypted")}</Alert>}
          </div>
        </SettingsCard>

        <SettingsCard title={t("mail.signIn")} description={t("mail.signInIntro")}>
          <div className="grid gap-5 md:grid-cols-2">
            <Field label={t("mail.method")} className="md:col-span-2">
              {(f) => (
                <Select {...f} value={auth.method} onChange={(e) => changeAuth({ method: e.target.value as MailConfig["auth"]["method"] })}>
                  {(["password", "oauth2", "none"] as const).map((m) => (
                    <option key={m} value={m}>
                      {t(`mail.methods.${m}`)}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            {auth.method !== "none" && (
              <Field label={t("mail.username")} className={auth.method === "oauth2" ? "md:col-span-2" : undefined}>
                {(f) => <Input {...f} autoComplete="off" autoCapitalize="none" value={auth.username} onChange={(e) => changeAuth({ username: e.target.value })} />}
              </Field>
            )}
            {auth.method === "password" && (
              <Field label={t("auth.password")}>{(f) => <Input {...f} type="password" autoComplete="new-password" value={auth.password} onChange={(e) => changeAuth({ password: e.target.value })} />}</Field>
            )}
            {auth.method === "oauth2" && (
              <>
                <Field label={t("mail.clientId")}>{(f) => <Input {...f} spellCheck={false} value={auth.oauth2ClientId} onChange={(e) => changeAuth({ oauth2ClientId: e.target.value })} />}</Field>
                <Field label={t("mail.clientSecret")}>
                  {(f) => <Input {...f} type="password" autoComplete="new-password" value={auth.oauth2ClientSecret} onChange={(e) => changeAuth({ oauth2ClientSecret: e.target.value })} />}
                </Field>
                <Field label={t("mail.refreshToken")} className="md:col-span-2">
                  {(f) => <Input {...f} type="password" autoComplete="new-password" value={auth.oauth2RefreshToken} onChange={(e) => changeAuth({ oauth2RefreshToken: e.target.value })} />}
                </Field>
                <Field label={t("mail.tokenUrl")} optional className="md:col-span-2">
                  {(f) => (
                    <Input {...f} type="url" spellCheck={false} value={auth.oauth2TokenUrl} onChange={(e) => changeAuth({ oauth2TokenUrl: e.target.value })} placeholder="https://login.microsoftonline.com/<tenant>/oauth2/v2.0/token" />
                  )}
                </Field>
              </>
            )}
          </div>
        </SettingsCard>

        <SettingsCard title={t("mail.sender")} description={t("mail.senderIntro")}>
          <div className="grid gap-5 md:grid-cols-2">
            <Field label={t("account.name")}>{(f) => <Input {...f} value={cfg.fromName} onChange={(e) => change({ fromName: e.target.value })} />}</Field>
            <Field label={t("account.email")}>{(f) => <Input {...f} type="email" value={cfg.fromAddress} onChange={(e) => change({ fromAddress: e.target.value })} placeholder="rond@example.com" />}</Field>
            <Field label={t("mail.replyTo")} optional className="md:col-span-2">
              {(f) => <Input {...f} type="email" value={cfg.replyTo} onChange={(e) => change({ replyTo: e.target.value })} />}
            </Field>
          </div>
        </SettingsCard>

        <SettingsCard title={t("mail.alerts")} description={t("mail.alertsIntro")}>
          <Field label={t("mail.alertRecipients")} hint={t("mail.alertRecipientsHint")}>
            {(f) => <ListInput {...f} values={cfg.alertRecipients} onValues={(alertRecipients) => change({ alertRecipients })} placeholder="admin@example.com" />}
          </Field>
        </SettingsCard>

        <SettingsCard title={t("mail.test")} description={t("mail.testIntro")}>
          <form
            className="flex flex-wrap items-end gap-2.5"
            onSubmit={(e) => {
              e.preventDefault();
              void sendTest();
            }}
          >
            <Field label={t("mail.testTo")} className="min-w-52 flex-1">
              {(f) => <Input {...f} type="email" required value={testTo} onChange={(e) => setTestTo(e.target.value)} />}
            </Field>
            <Button type="submit" variant="secondary" className="min-h-[46px]" icon={<Send className="size-4" aria-hidden />} loading={busy === "test"} disabled={!testTo.trim() || !!busy}>
              {t("mail.sendTest")}
            </Button>
          </form>
        </SettingsCard>

        <SettingsCard title={t("mail.advanced")} description={t("mail.advancedIntro")}>
          <div className="space-y-5">
            <Switch checked={cfg.verifyCertificate} onChange={(verifyCertificate) => change({ verifyCertificate })} label={t("mail.verifyCertificate")} />
            {!cfg.verifyCertificate && <Alert tone="warn">{t("mail.certificateOff")}</Alert>}
            <Field label={t("mail.minTls")} className="max-w-60">
              {(f) => (
                <Select {...f} value={cfg.minTlsVersion} onChange={(e) => change({ minTlsVersion: e.target.value as MailConfig["minTlsVersion"] })}>
                  <option value="TLSv1.2">TLS 1.2</option>
                  <option value="TLSv1.3">TLS 1.3</option>
                </Select>
              )}
            </Field>
            <Switch checked={dkim.enabled} onChange={(enabled) => changeDkim({ enabled })} label={t("mail.dkim")} description={t("mail.dkimHint")} />
            {dkim.enabled && (
              <div className="grid gap-5 md:grid-cols-2">
                <Field label={t("mail.dkimDomain")}>{(f) => <Input {...f} spellCheck={false} value={dkim.domain} onChange={(e) => changeDkim({ domain: e.target.value })} placeholder="example.com" />}</Field>
                <Field label={t("mail.dkimSelector")}>{(f) => <Input {...f} spellCheck={false} value={dkim.selector} onChange={(e) => changeDkim({ selector: e.target.value })} placeholder="rond" />}</Field>
                <Field label={t("mail.dkimKey")} className="md:col-span-2">
                  {(f) => <CodeArea {...f} value={dkim.privateKey} onChange={(e) => changeDkim({ privateKey: e.target.value })} placeholder="-----BEGIN PRIVATE KEY-----" />}
                </Field>
              </div>
            )}
          </div>
        </SettingsCard>
      </div>
      <SaveBar form={form}>
        <Button variant="secondary" icon={<PlugZap className="size-4" aria-hidden />} loading={busy === "verify"} disabled={!cfg.host || !!busy} onClick={() => void verify()}>
          {t("common.test")}
        </Button>
      </SaveBar>
    </>
  );
}

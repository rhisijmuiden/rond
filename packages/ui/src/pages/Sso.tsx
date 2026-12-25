import { Check, Copy, PlugZap } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { post } from "../api";
import { Ring } from "../components/Ring";
import { Alert, Button, Field, IconButton, Input, ListInput, Mono, PageHeader, SettingsCard, Switch } from "../components/ui";
import { useSession } from "../session";
import { SaveBar, useSettingsForm } from "../settings";

interface SsoConfig {
  enabled: boolean;
  tenantId: string;
  clientId: string;
  clientSecret: string;
  publicUrl: string;
  buttonLabel: string;
  allowedDomains: string[];
  redirectUri: string;
  callbackPath: string;
}

const toPayload = ({ redirectUri: _r, callbackPath: _c, ...config }: SsoConfig) => config;

function CopyValue({ value, label }: { value: string; label: string }) {
  const { t } = useTranslation();
  const [done, setDone] = useState(false);
  return (
    <div className="flex items-center gap-2 rounded-md bg-surface-2 py-0.5 pr-0.5 pl-3">
      <Mono className="min-w-0 flex-1 break-all">{value}</Mono>
      <IconButton
        label={done ? t("common.copied") : `${t("common.copy")}: ${label}`}
        onClick={() =>
          void navigator.clipboard?.writeText(value).then(() => {
            setDone(true);
            setTimeout(() => setDone(false), 1500);
          })
        }
      >
        {done ? <Check className="size-4 text-ok" aria-hidden /> : <Copy className="size-4" aria-hidden />}
      </IconButton>
    </div>
  );
}

export function SsoPage() {
  const { t } = useTranslation();
  const { refresh } = useSession();
  // The People page and the start page follow this setting.
  const form = useSettingsForm<SsoConfig>("/api/settings/sso", { toPayload, onSaved: refresh });
  const { draft: cfg, change, busy, run, payload } = form;

  if (!cfg)
    return (
      <>
        <PageHeader title={t("sso.title")} description={t("sso.intro")} />
        {form.placeholder}
      </>
    );

  const address = cfg.publicUrl.trim();
  const isLocal = /^http:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(address);
  const redirectUri = address ? `${address.replace(/\/+$/, "")}${cfg.callbackPath}` : cfg.redirectUri;
  const done = {
    address: !!address,
    entra: !!cfg.tenantId && !!cfg.clientId && !!cfg.clientSecret,
    domains: cfg.allowedDomains.length > 0,
  };
  const complete = done.address && done.entra && done.domains;

  const test = () =>
    run("test", async () => {
      const r = await post<{ ok: boolean; error?: string }>("/api/settings/sso/test", { config: payload() });
      return r.ok ? { tone: "ok", text: t("sso.testOk") } : { tone: "bad", text: t("sso.testFailed", { reason: r.error ?? "" }) };
    });

  return (
    <>
      <PageHeader title={t("sso.title")} description={t("sso.intro")} />
      <div className="space-y-5">
        <SettingsCard icon={<Ring size={24} value={done.address ? 1 : 0} />} title={t("sso.addressTitle")} description={t("sso.addressIntro")}>
          <div className="space-y-5">
            <Field label={t("sso.publicUrl")} hint={t("sso.publicUrlHint")}>
              {(f) => <Input {...f} type="url" value={cfg.publicUrl} onChange={(e) => change({ publicUrl: e.target.value })} placeholder="https://rond.example.com" />}
            </Field>
            {address.startsWith("http://") && !isLocal && <Alert tone="warn">{t("sso.httpsRequired")}</Alert>}
            <div>
              <p className="mb-1.5 font-semibold">{t("sso.redirectUri")}</p>
              <CopyValue value={redirectUri} label={t("sso.redirectUri")} />
              <p className="mt-1.5 text-[13px] text-muted">{t("sso.redirectUriHint")}</p>
            </div>
          </div>
        </SettingsCard>

        <SettingsCard icon={<Ring size={24} value={done.entra ? 1 : 0} />} title={t("sso.entraTitle")} description={t("sso.entraIntro")}>
          <div className="grid gap-5">
            <Field label={t("sso.tenantId")}>
              {(f) => <Input {...f} className="font-mono pointer-fine:text-[13px]!" spellCheck={false} value={cfg.tenantId} onChange={(e) => change({ tenantId: e.target.value })} placeholder="00000000-0000-0000-0000-000000000000" />}
            </Field>
            <Field label={t("sso.clientId")}>
              {(f) => <Input {...f} className="font-mono pointer-fine:text-[13px]!" spellCheck={false} value={cfg.clientId} onChange={(e) => change({ clientId: e.target.value })} placeholder="00000000-0000-0000-0000-000000000000" />}
            </Field>
            <Field label={t("sso.clientSecret")} hint={t("sso.clientSecretHint")}>
              {(f) => <Input {...f} type="password" autoComplete="new-password" value={cfg.clientSecret} onChange={(e) => change({ clientSecret: e.target.value })} />}
            </Field>
          </div>
        </SettingsCard>

        <SettingsCard icon={<Ring size={24} value={done.domains ? 1 : 0} />} title={t("sso.whoTitle")} description={t("sso.whoIntro")}>
          <Field label={t("sso.domains")} hint={t("sso.domainsHint")}>
            {(f) => <ListInput {...f} values={cfg.allowedDomains} onValues={(allowedDomains) => change({ allowedDomains })} placeholder="example.com" />}
          </Field>
        </SettingsCard>

        <SettingsCard icon={<Ring size={24} value={cfg.enabled && complete ? 1 : 0} />} title={t("sso.enableTitle")} description={t("sso.fallback")}>
          <div className="space-y-5">
            <Switch checked={cfg.enabled} disabled={!complete && !cfg.enabled} onChange={(v) => change({ enabled: v })} label={t("sso.enable")} description={complete ? undefined : t("sso.incomplete")} />
            <Field label={t("sso.buttonLabel")} optional>
              {(f) => <Input {...f} maxLength={60} value={cfg.buttonLabel} onChange={(e) => change({ buttonLabel: e.target.value })} placeholder={t("auth.signInMicrosoft")} />}
            </Field>
          </div>
        </SettingsCard>
      </div>
      <SaveBar form={form}>
        <Button variant="secondary" icon={<PlugZap className="size-4" aria-hidden />} loading={busy === "test"} disabled={!done.entra || !!busy} onClick={() => void test()}>
          {t("common.test")}
        </Button>
      </SaveBar>
    </>
  );
}

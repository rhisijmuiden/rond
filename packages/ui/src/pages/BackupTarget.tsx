import { Check, Cloud, Copy, ExternalLink, LogIn, PlugZap } from "lucide-react";
import { useEffect, useState, type InputHTMLAttributes } from "react";
import { useTranslation } from "react-i18next";
import { get, post } from "../api";
import { Dialog, intoSight } from "../components/Dialog";
import { Alert, Button, CodeArea, Field, Input, More, Select, Switch, copyText, cx } from "../components/ui";
import { useErrorText } from "../errors";
import type { Result } from "../settings";

export type Protocol = "smb" | "onedrive" | "scp" | "ftps" | "ftp";
export interface Target {
  id?: number;
  name: string;
  protocol: Protocol;
  enabled: boolean;
  config: Record<string, string | number | boolean>;
}

const PROTOCOLS: Protocol[] = ["smb", "onedrive", "scp", "ftps", "ftp"];
const DEFAULTS: Record<Protocol, Target["config"]> = {
  smb: { host: "", share: "", directory: "rond-backups", username: "", password: "", domain: "", protocol: "SMB3", encrypt: false },
  onedrive: { tenant: "common", clientId: "", folder: "Rond-backups", refreshToken: "", account: "" },
  scp: { host: "", port: 22, username: "", authMethod: "key", password: "", privateKey: "", passphrase: "", directory: "backups", hostKeySha256: "" },
  ftps: { host: "", port: 21, username: "", password: "", directory: "/backups", tlsMode: "explicit", verifyCertificate: true },
  ftp: { host: "", port: 21, username: "", password: "", directory: "/backups" },
};

const FTPS_PORT: Record<string, number> = { explicit: 21, implicit: 990 };

/** Splits a pasted path (\\nas\share\folder or //nas/share/folder) into server, share and folder. */
function parseUncPath(v: string) {
  const m = /^(?:\\\\|\/\/|smb:\/\/)([^\\/]+)[\\/]+([^\\/]+)(?:[\\/]+(.*))?$/.exec(v.trim());
  return m && { host: m[1]!, share: m[2]!, directory: (m[3] ?? "").replace(/\\/g, "/").replace(/\/+$/, "") };
}

/** One line for under the name of a location: where its backups go. */
export function targetWhere({ protocol, config: c }: Target): string {
  if (protocol === "smb") return `\\\\${c.host}\\${c.share}${c.directory ? `\\${String(c.directory).replace(/\//g, "\\")}` : ""}`;
  if (protocol === "onedrive") return `${c.account || "OneDrive"}: /${String(c.folder ?? "").replace(/^\/+/, "")}`;
  return `${c.host}:${c.directory}`;
}

function isReady({ name, protocol, config: c }: Target) {
  if (!name.trim()) return false;
  if (protocol === "smb") return !!c.host && !!c.share;
  if (protocol === "onedrive") return !!c.clientId && !!c.refreshToken;
  return !!c.host;
}

interface DeviceFlow {
  flowId: string;
  userCode: string;
  verificationUri: string;
  interval: number;
}

/** Signs in to OneDrive with a code on another page; the browser only ever gets a reference to the sign-in. */
function OneDriveConnect({ config, onConnected }: { config: Target["config"]; onConnected: (refreshToken: string, account: string) => void }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const [flow, setFlow] = useState<DeviceFlow | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!flow) return;
    const pause = Math.max(2, flow.interval) * 1000;
    let timer = setTimeout(poll, pause);
    async function poll() {
      try {
        const r = await post<{ status: "pending" | "done" | "error"; refreshToken?: string; account?: string; error?: string }>("/api/backup/onedrive/poll", { flowId: flow!.flowId });
        if (r.status === "pending") {
          timer = setTimeout(poll, pause);
          return;
        }
        setFlow(null);
        if (r.status === "done") onConnected(r.refreshToken!, r.account ?? "");
        else setError(r.error ?? t("errors.generic"));
      } catch (e) {
        setFlow(null);
        setError(errorText(e));
      }
    }
    return () => clearTimeout(timer);
    // Restart only for another sign-in, not when the form around it renders again.
  }, [flow]);

  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await post<{ ok: boolean; error?: string } & DeviceFlow>("/api/backup/onedrive/start", { tenant: config.tenant || "common", clientId: config.clientId });
      if (r.ok) setFlow(r);
      else setError(r.error ?? t("errors.generic"));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const connected = !!config.refreshToken;
  return (
    <div className="space-y-3 rounded-md border border-line p-4">
      <div className="flex flex-wrap items-center gap-3">
        <Cloud className="size-5 text-link" aria-hidden />
        <p className="min-w-40 flex-1">{connected ? <strong>{t("backup.onedrive.connected", { account: config.account || "Microsoft" })}</strong> : t(config.clientId ? "backup.onedrive.notConnected" : "backup.onedrive.needsClient")}</p>
        <Button size="sm" variant={connected ? "secondary" : "primary"} icon={<LogIn className="size-4" aria-hidden />} loading={busy} disabled={!config.clientId || !!flow} onClick={() => void start()}>
          {t(connected ? "backup.onedrive.reconnect" : "backup.onedrive.connect")}
        </Button>
      </div>
      {flow && (
        <div role="status" className="space-y-3 rounded-md bg-brand-soft p-4">
          <p>
            {t("backup.onedrive.step1")}{" "}
            <a href={flow.verificationUri} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-semibold text-link underline underline-offset-3">
              {flow.verificationUri.replace(/^https?:\/\//, "")}
              <ExternalLink className="size-3.5" aria-hidden />
            </a>
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <p>{t("backup.onedrive.step2")}</p>
            <span className="rounded-md border border-line bg-surface px-3 py-1.5 font-mono text-lg font-semibold tracking-widest">{flow.userCode}</span>
            <Button
              size="sm"
              variant="ghost"
              icon={copied ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}
              onClick={async (e) => setCopied(await copyText(flow.userCode, e.currentTarget.previousElementSibling!))}
            >
              {t(copied ? "common.copied" : "common.copy")}
            </Button>
          </div>
          <p className="text-small text-muted">{t("backup.onedrive.waiting")}</p>
        </div>
      )}
      {error && <Alert tone="bad">{error}</Alert>}
    </div>
  );
}

export function TargetDialog({ initial, onClose, onSaved }: { /** null: a new location. */ initial: Target | null; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const [target, setTarget] = useState<Target>(initial ?? { name: "", protocol: "smb", enabled: true, config: DEFAULTS.smb });
  const [message, setMessage] = useState<Result | null>(null);
  const [busy, setBusy] = useState<"test" | "save" | null>(null);
  const { protocol, config: c } = target;
  const change = (patch: Target["config"]) => setTarget((cur) => ({ ...cur, config: { ...cur.config, ...patch } }));

  const pickProtocol = async (next: Protocol) => {
    setMessage(null);
    setTarget((cur) => ({ ...cur, protocol: next, config: DEFAULTS[next] }));
    if (next !== "onedrive") return;
    // The app registration for signing in can be used here as well.
    const known = await get<{ tenant: string; clientId: string }>("/api/backup/onedrive/defaults").catch(() => null);
    if (known) change({ tenant: known.tenant, clientId: known.clientId });
  };

  const run = async (what: "test" | "save", fn: () => Promise<void>) => {
    setBusy(what);
    setMessage(null);
    try {
      await fn();
    } catch (e) {
      setMessage({ tone: "bad", text: errorText(e) });
    } finally {
      setBusy(null);
    }
  };
  const test = () =>
    run("test", async () => {
      const r = await post<{ ok: boolean; error?: string; hostKeySha256?: string }>("/api/backup/targets/test", target);
      if (r.ok && r.hostKeySha256 && !c.hostKeySha256) change({ hostKeySha256: r.hostKeySha256 });
      // A code of our own, or else what the location said.
      setMessage(r.ok ? { tone: "ok", text: t("backup.testOk") } : { tone: "bad", text: t([`errors.${r.error}`, "backup.testFailed"], { reason: r.error ?? "" }) });
    });
  const save = () =>
    run("save", async () => {
      await post("/api/backup/targets", target);
      onSaved();
    });

  /** A plain field of the location; the label is the text with the same name. */
  const field = (key: string, { optional, wide, hint, ...input }: InputHTMLAttributes<HTMLInputElement> & { optional?: boolean; wide?: boolean; hint?: string } = {}) => (
    <Field label={t(`backup.fields.${key}`)} optional={optional} hint={hint} className={wide ? "md:col-span-2" : undefined}>
      {(f) => (
        <Input
          spellCheck={false}
          autoCapitalize="none"
          autoComplete={input.type === "password" ? "new-password" : "off"}
          {...input}
          {...f}
          value={String(c[key] ?? "")}
          onChange={input.onChange ?? ((e) => change({ [key]: input.type === "number" ? Number(e.target.value) : e.target.value }))}
        />
      )}
    </Field>
  );

  return (
    <Dialog
      wide
      title={initial ? initial.name : t("backup.addTarget")}
      busy={busy === "save"}
      onClose={onClose}
      onSubmit={() => isReady(target) && void save()}
      footer={
        <>
          <Button variant="secondary" className="md:mr-auto" icon={<PlugZap className="size-4" aria-hidden />} loading={busy === "test"} disabled={!isReady(target) || busy === "save"} onClick={() => void test()}>
            {t("common.test")}
          </Button>
          <Button variant="secondary" className="max-md:hidden" disabled={busy === "save"} onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" loading={busy === "save"} disabled={!isReady(target) || busy === "test"}>
            {t("common.save")}
          </Button>
        </>
      }
    >
      <fieldset disabled={busy === "save"} className="grid min-w-0 gap-5 md:grid-cols-2">
        <Field label={t("account.name")}>{(f) => <Input {...f} value={target.name} onChange={(e) => setTarget({ ...target, name: e.target.value })} placeholder={t("backup.namePlaceholder")} />}</Field>
        <Field label={t("backup.protocol")}>
          {(f) => (
            <Select {...f} value={protocol} disabled={!!initial} onChange={(e) => void pickProtocol(e.target.value as Protocol)}>
              {PROTOCOLS.map((p) => (
                <option key={p} value={p}>
                  {t(`backup.protocols.${p}`)}
                </option>
              ))}
            </Select>
          )}
        </Field>
        {protocol === "ftp" && (
          <Alert tone="warn" className="md:col-span-2">
            {t("backup.ftpWarning")}
          </Alert>
        )}

        {protocol === "smb" && (
          <>
            {field("host", {
              placeholder: "nas.example.com",
              hint: t("backup.smbHostHint"),
              onChange: (e) => change(parseUncPath(e.target.value) ?? { host: e.target.value }),
            })}
            {field("share", { placeholder: "backup" })}
            {field("directory", { wide: true, hint: t("backup.folderHint") })}
            {field("username")}
            {field("password", { type: "password" })}
            {field("domain", { optional: true, placeholder: "WORKGROUP" })}
            <Field label={t("backup.fields.protocol")}>
              {(f) => (
                <Select {...f} value={String(c.protocol)} onChange={(e) => change({ protocol: e.target.value })}>
                  <option value="SMB3">{t("backup.smb3")}</option>
                  <option value="SMB2">{t("backup.smb2")}</option>
                </Select>
              )}
            </Field>
            <div className="md:col-span-2">
              <Switch checked={c.encrypt === true} onChange={(encrypt) => change({ encrypt })} label={t("backup.smbEncrypt")} />
            </div>
          </>
        )}

        {protocol === "onedrive" && (
          <>
            <div className="md:col-span-2">
              <OneDriveConnect config={c} onConnected={(refreshToken, account) => change({ refreshToken, account })} />
            </div>
            {field("folder", { wide: true, hint: t("backup.folderHint") })}
            <More title={t("backup.onedrive.registration")} className="md:col-span-2" open={!c.clientId || undefined}>
              <p className="text-small text-muted">{t("backup.onedrive.registrationHint")}</p>
              <div className="mt-4 grid gap-5 md:grid-cols-2">
                {field("tenant", { placeholder: "common" })}
                {field("clientId")}
              </div>
            </More>
          </>
        )}

        {(protocol === "scp" || protocol === "ftps" || protocol === "ftp") && (
          <>
            {field("host", { placeholder: "backup.example.com" })}
            {field("port", { type: "number", min: 1, max: 65535 })}
            {field("username")}
            {field("directory", { hint: t("backup.folderHint") })}
          </>
        )}
        {(protocol === "ftps" || protocol === "ftp") && field("password", { type: "password", wide: protocol === "ftp" })}
        {protocol === "ftps" && (
          <>
            <Field label={t("backup.fields.tlsMode")}>
              {(f) => (
                <Select {...f} value={String(c.tlsMode)} onChange={(e) => change({ tlsMode: e.target.value, port: c.port === FTPS_PORT[String(c.tlsMode)] ? FTPS_PORT[e.target.value]! : c.port! })}>
                  <option value="explicit">{t("backup.tlsExplicit")}</option>
                  <option value="implicit">{t("backup.tlsImplicit")}</option>
                </Select>
              )}
            </Field>
            <div className="md:col-span-2">
              <Switch checked={c.verifyCertificate !== false} onChange={(verifyCertificate) => change({ verifyCertificate })} label={t("backup.verifyCertificate")} />
            </div>
          </>
        )}
        {protocol === "scp" && (
          <>
            <Field label={t("backup.fields.authMethod")} className={cx(c.authMethod === "password" ? undefined : "md:col-span-2")}>
              {(f) => (
                <Select {...f} value={String(c.authMethod)} onChange={(e) => change({ authMethod: e.target.value })}>
                  <option value="key">{t("backup.authKey")}</option>
                  <option value="password">{t("backup.authPassword")}</option>
                </Select>
              )}
            </Field>
            {c.authMethod === "password" ? (
              field("password", { type: "password" })
            ) : (
              <>
                <Field label={t("backup.fields.privateKey")} className="md:col-span-2">
                  {(f) => <CodeArea {...f} value={String(c.privateKey)} onChange={(e) => change({ privateKey: e.target.value })} placeholder="-----BEGIN OPENSSH PRIVATE KEY-----" />}
                </Field>
                {field("passphrase", { type: "password", optional: true, wide: true })}
              </>
            )}
            {field("hostKeySha256", { wide: true, hint: t("backup.hostKeyHint") })}
          </>
        )}
        <div className="md:col-span-2">
          <Switch checked={target.enabled} onChange={(enabled) => setTarget({ ...target, enabled })} label={t("backup.targetEnabled")} />
        </div>
        {/* Below the fields, next to the buttons: that is where someone looks after a test. */}
        {message && (
          <Alert ref={intoSight} tone={message.tone} className="md:col-span-2">
            {message.text}
          </Alert>
        )}
      </fieldset>
    </Dialog>
  );
}

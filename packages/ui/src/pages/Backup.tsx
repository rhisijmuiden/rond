import { Pencil, Plus, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { del, formatBytes, get, post } from "../api";
import { ConfirmDialog } from "../components/Dialog";
import { WeeklyPicker } from "../components/WeeklyPicker";
import { Alert, Button, Card, CardTitle, Chip, Field, IconButton, Input, LoadFailed, Loading, Mono, PageHeader, Pill, Select, Switch, cx, type Tone } from "../components/ui";
import { useErrorText } from "../errors";
import { formatDateTime } from "../i18n";
import { asRefusal, restoreBackup, type RestoreError } from "../restore";
import { unsaved } from "../sending";
import { SaveBar, useSettingsForm, type Result } from "../settings";
import { parseCron } from "../weekly";
import { TargetDialog, targetWhere, type Target } from "./BackupTarget";

type Kind = "full" | "incremental";
interface Run {
  id: string;
  targetName: string | null;
  kind: Kind;
  status: "running" | "success" | "failed";
  sizeBytes: number | null;
  error: string | null;
  startedAt: string;
}
interface Runs {
  running: boolean;
  runs: Run[];
  restoreError: RestoreError | null;
}
interface Schedule {
  enabled: boolean;
  targetIds: number[];
  fullCron: string;
  incrementalCron: string;
  retentionFull: number;
  notifyOnFailure: boolean;
  notifyOnSuccess: boolean;
  /** The zone of both cron lines. This and what follows only the server sets. */
  timeZone: string;
  nextRuns: (string | null)[];
  failedAt: string | null;
}
interface RemoteBackup {
  id: string;
  kind: Kind;
  createdAt: string;
  host: string;
  version: string;
}

const STATUS_TONE: Record<Run["status"], Tone> = { success: "ok", failed: "bad", running: "info" };
const PAD = "p-5 md:p-[22px]";
const ROW = "flex flex-wrap items-center gap-3 border-t border-line py-2.5";

const TargetSelect = ({ targets, value, onChange, ...rest }: { id: string; targets: Target[]; value: number | undefined; onChange: (id: number) => void }) => (
  <Select {...rest} value={value ?? ""} disabled={!targets.length} onChange={(e) => onChange(Number(e.target.value))}>
    {targets.map((tg) => (
      <option key={tg.id} value={tg.id}>
        {tg.name}
      </option>
    ))}
  </Select>
);

const FULL_CRON = "0 3 * * 0";
const INCREMENTAL_CRON = "0 3 * * 1-6";

function ScheduleCard({ targets, form }: { targets: Target[]; form: ReturnType<typeof useSettingsForm<Schedule>> }) {
  const { t, i18n } = useTranslation();
  const { draft: s, change, dirty } = form;
  const hasTarget = targets.some((tg) => tg.enabled && s?.targetIds.includes(tg.id!));
  const next = (i: number) => (s?.nextRuns[i] && hasTarget && !dirty ? t("backup.nextRun", { time: formatDateTime(s.nextRuns[i]!, i18n.language, s.timeZone) }) : undefined);
  const full = s && parseCron(s.fullCron);
  const incremental = s && parseCron(s.incrementalCron);
  const [alertsArrive, setAlertsArrive] = useState(true);
  useEffect(() => {
    get<{ enabled: boolean; alertRecipients: string[] }>("/api/settings/mail").then((mail) => setAlertsArrive(mail.enabled && mail.alertRecipients.length > 0), () => undefined);
  }, []);
  const sameMoment = full && incremental && full.time === incremental.time && full.days.some((d) => incremental.days.includes(d));
  return (
    <Card className={cx(PAD, "space-y-5")}>
      <CardTitle title={t("backup.schedule")} description={t("backup.scheduleIntro")} />
      {!s ? (
        form.placeholder
      ) : (
        <>
          <Switch checked={s.enabled} disabled={!targets.length && !s.enabled} onChange={(enabled) => change({ enabled, targetIds: enabled && !s.targetIds.length ? targets.map((tg) => tg.id!) : s.targetIds })} label={t("backup.scheduleEnabled")} description={targets.length ? undefined : t("backup.needsTarget")} />
          {targets.length > 0 && (
            <div role="group" aria-label={t("backup.useTargets")}>
              <p className="mb-1.5 font-semibold">{t("backup.useTargets")}</p>
              <div className="flex flex-wrap gap-2">
                {targets.map((tg) => {
                  const on = s.targetIds.includes(tg.id!);
                  return (
                    <Pill key={tg.id} on={on} onClick={() => change({ targetIds: on ? s.targetIds.filter((id) => id !== tg.id) : [...s.targetIds, tg.id!] })}>
                      {tg.enabled ? tg.name : `${tg.name} (${t("backup.off").toLowerCase()})`}
                    </Pill>
                  );
                })}
              </div>
            </div>
          )}
          {s.enabled && !hasTarget && <Alert tone="warn">{t("backup.noTargetChosen")}</Alert>}
          <WeeklyPicker label={t("backup.fullCron")} value={s.fullCron} fallback={FULL_CRON} hint={next(0)} onChange={(fullCron) => change({ fullCron })} />
          <WeeklyPicker label={t("backup.incrementalCron")} value={s.incrementalCron} fallback={INCREMENTAL_CRON} hint={next(1)} onChange={(incrementalCron) => change({ incrementalCron })} />
          {sameMoment && <p className="text-small text-muted">{t("backup.sameMoment")}</p>}
          {s.timeZone !== Intl.DateTimeFormat().resolvedOptions().timeZone && <p className="text-small text-muted">{t("backup.timeZone", { zone: s.timeZone })}</p>}
          <Field label={t("backup.retention")} hint={t("backup.retentionHint")}>
            {(f) => <Input {...f} type="number" min={1} max={365} className="max-w-28" value={s.retentionFull} onChange={(e) => change({ retentionFull: Number(e.target.value) })} />}
          </Field>
          <div className="space-y-3">
            <Switch checked={s.notifyOnFailure} onChange={(notifyOnFailure) => change({ notifyOnFailure })} label={t("backup.notifyFailure")} />
            <Switch checked={s.notifyOnSuccess} onChange={(notifyOnSuccess) => change({ notifyOnSuccess })} label={t("backup.notifySuccess")} />
            {(s.notifyOnFailure || s.notifyOnSuccess) && !alertsArrive && (
              <Alert tone="warn">
                {t("backup.noAlerts")}{" "}
                <Link to="/settings/mail" className="font-semibold whitespace-nowrap underline underline-offset-3">
                  {t("backup.toMail")}
                </Link>
              </Alert>
            )}
          </div>
        </>
      )}
    </Card>
  );
}

function RestoreCard({ targets, lastError, onFailed }: { targets: Target[]; /** Why the last restore failed. */ lastError: RestoreError | null; onFailed: () => void }) {
  const { t, i18n } = useTranslation();
  const errorText = useErrorText();
  const [picked, setPicked] = useState<number>();
  const [backups, setBackups] = useState<RemoteBackup[] | null>(null);
  const [asking, setAsking] = useState<RemoteBackup | null>(null);
  const [message, setMessage] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const [restoring, setRestoring] = useState<string | null>(null);
  const targetId = picked ?? targets[0]?.id;
  // Also for who opens the page later, or saw it fail and then asks for the list again.
  const shown = message ?? (lastError && { tone: "bad" as const, text: errorText(asRefusal(lastError)) });
  const list = async () => {
    setBusy(true);
    setBackups(null);
    setMessage(null);
    try {
      setBackups(await get<RemoteBackup[]>(`/api/backup/remote/${targetId}`));
    } catch (e) {
      setMessage({ tone: "bad", text: errorText(e) });
    } finally {
      setBusy(false);
    }
  };
  const restore = async ({ id }: RemoteBackup) => {
    setRestoring(id);
    setMessage({ tone: "info", text: t("backup.restoring") });
    try {
      await restoreBackup(targetId!, id);
      unsaved.clear(); // nothing to ask about: those were settings of before
      window.location.reload();
    } catch (e) {
      setMessage({ tone: "bad", text: errorText(e) });
      setRestoring(null);
      onFailed();
    }
  };
  return (
    <Card className={cx(PAD, "space-y-4")}>
      <CardTitle title={t("backup.restoreTitle")} description={t("backup.restoreIntro")} />
      <div className="flex flex-wrap items-end gap-2.5">
        <Field label={t("backup.location")} className="min-w-[min(100%,11rem)] flex-1">
          {(f) => (
            <TargetSelect
              {...f}
              targets={targets}
              value={targetId}
              onChange={(id) => {
                setPicked(id);
                setBackups(null);
              }}
            />
          )}
        </Field>
        <Button variant="secondary" className="min-h-[46px]" loading={busy} disabled={!targetId || !!restoring} onClick={() => void list()}>
          {t("backup.list")}
        </Button>
      </div>
      {shown && <Alert tone={shown.tone}>{shown.text}</Alert>}
      {backups?.length === 0 && <p className="text-muted">{t("backup.nothingThere")}</p>}
      {!!backups?.length && (
        <ul className="max-h-80 overflow-y-auto">
          {backups.map((b) => (
            <li key={b.id} className={ROW}>
              <div className="min-w-[min(100%,8rem)] flex-1">
                <p className="font-semibold">{formatDateTime(b.createdAt, i18n.language)}</p>
                <p className="truncate text-small text-muted">
                  {t(`backup.kinds.${b.kind}`)}, {b.host}, v{b.version}
                </p>
              </div>
              <Button size="sm" variant="secondary" className="ml-auto" loading={restoring === b.id} disabled={!!restoring && restoring !== b.id} onClick={() => setAsking(b)}>
                {t("backup.restore")}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {asking && (
        <ConfirmDialog
          title={t("backup.restoreConfirmTitle")}
          action={t("backup.restore")}
          onClose={() => setAsking(null)}
          onConfirm={async () => void restore(asking)}
        >
          {t("backup.restoreConfirm", { date: formatDateTime(asking.createdAt, i18n.language) })}
        </ConfirmDialog>
      )}
    </Card>
  );
}

const TH = "border-b border-line px-2.5 py-3 text-left text-xs font-semibold text-muted first:pl-5 last:pr-5 md:first:pl-[22px] md:last:pr-[22px]";
const TD = "border-b border-line px-2.5 py-3 align-top group-last:border-b-0 first:pl-5 last:pr-5 md:first:pl-[22px] md:last:pr-[22px]";
const WHY = "mt-1.5 max-w-prose text-small [overflow-wrap:anywhere] text-bad";

function HistoryCard({ runs }: { runs: Run[] }) {
  const { t, i18n } = useTranslation();
  return (
    <Card className="overflow-hidden">
      <h2 className={cx(PAD, "pb-2! text-lg tracking-tight")}>{t("backup.history")}</h2>
      {runs.length === 0 ? (
        <p className={cx(PAD, "pt-0! text-muted")}>{t("backup.noRuns")}</p>
      ) : (
        <table className="w-full border-separate border-spacing-0">
          <thead>
            <tr>
              <th className={TH}>{t("backup.started")}</th>
              <th className={cx(TH, "max-md:hidden")}>{t("backup.kind")}</th>
              <th className={cx(TH, "max-md:hidden")}>{t("backup.location")}</th>
              <th className={cx(TH, "text-right max-md:hidden")}>{t("backup.size")}</th>
              <th className={TH}>{t("backup.result")}</th>
            </tr>
          </thead>
          <tbody>
            {runs.map((r) => (
              <tr key={r.id} className="group">
                <td className={TD}>
                  {formatDateTime(r.startedAt, i18n.language)}
                  <span className="block text-small text-muted md:hidden">
                    {t(`backup.kinds.${r.kind}`)}, {r.targetName ?? "–"}
                  </span>
                  {r.error && <p className={cx(WHY, "md:hidden")}>{r.error}</p>}
                </td>
                <td className={cx(TD, "max-md:hidden")}>{t(`backup.kinds.${r.kind}`)}</td>
                <td className={cx(TD, "max-md:hidden")}>{r.targetName ?? "–"}</td>
                <td className={cx(TD, "text-right whitespace-nowrap max-md:hidden")}>
                  <Mono>{formatBytes(r.sizeBytes)}</Mono>
                </td>
                <td className={TD}>
                  <Chip tone={STATUS_TONE[r.status]}>{t(`backup.statuses.${r.status}`)}</Chip>
                  {r.error && <p className={cx(WHY, "max-md:hidden")}>{r.error}</p>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}

export function BackupPage() {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const [targets, setTargets] = useState<Target[] | null>(null);
  const [runs, setRuns] = useState<Runs>({ running: false, runs: [], restoreError: null });
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState<Target | "new" | null>(null);
  const [removing, setRemoving] = useState<Target | null>(null);
  const [picked, setPicked] = useState<number>();
  const [error, setError] = useState<string | null>(null);
  /** Somebody started one here, so this page tells how it ended. */
  const [started, setStarted] = useState(false);
  const schedule = useSettingsForm<Schedule>("/api/backup/schedule", { toPayload: ({ timeZone: _z, nextRuns: _n, failedAt: _f, ...s }) => s });

  const loadRuns = useCallback(() => get<Runs>("/api/backup/runs").then(setRuns), []);
  const load = useCallback(() => {
    setFailed(false);
    Promise.all([get<Target[]>("/api/backup/targets").then(setTargets), loadRuns()]).catch(() => setFailed(true));
  }, [loadRuns]);
  useEffect(load, [load]);
  useEffect(() => {
    if (!runs.running) return;
    const timer = setInterval(() => void loadRuns().catch(() => undefined), 2500);
    return () => clearInterval(timer);
  }, [runs.running, loadRuns]);

  const targetId = targets?.some((tg) => tg.id === picked) ? picked : targets?.[0]?.id;
  const ended = started && !runs.running ? runs.runs[0] : undefined;
  const start = async (kind: Kind) => {
    setError(null);
    setStarted(false);
    try {
      await post("/api/backup/run", { targetId, kind });
      setRuns((r) => ({ ...r, running: true }));
      setStarted(true);
    } catch (e) {
      setError(errorText(e));
    }
  };

  return (
    <>
      <PageHeader title={t("backup.title")} description={t("backup.intro")} />
      {failed ? (
        <LoadFailed onRetry={load} />
      ) : !targets ? (
        <Loading />
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 xl:grid-cols-[repeat(2,minmax(0,1fr))]">
          <div className="flex flex-col gap-5">
            <Card className={PAD}>
              <CardTitle
                title={t("backup.targets")}
                description={t("backup.targetsIntro")}
                actions={
                  <Button size="sm" icon={<Plus className="size-4" aria-hidden />} onClick={() => setEditing("new")}>
                    {t("backup.addTarget")}
                  </Button>
                }
              />
              <ul className="mt-4">
                {targets.length === 0 && <li className="border-t border-line pt-4 text-muted">{t("backup.noTargets")}</li>}
                {targets.map((tg) => (
                  <li key={tg.id} className={ROW}>
                    <div className="min-w-[min(100%,8rem)] flex-1">
                      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-semibold">
                        {tg.name}
                        {tg.protocol === "ftp" && <Chip tone="warn">{t("backup.unencrypted")}</Chip>}
                        {!tg.enabled && <Chip>{t("backup.off")}</Chip>}
                      </p>
                      <Mono className="mt-0.5 block truncate text-muted">{targetWhere(tg)}</Mono>
                    </div>
                    <span className="ml-auto flex">
                      <IconButton label={t("backup.editTarget", { name: tg.name })} onClick={() => setEditing(tg)}>
                        <Pencil className="size-4" aria-hidden />
                      </IconButton>
                      <IconButton label={t("backup.removeTarget", { name: tg.name })} onClick={() => setRemoving(tg)}>
                        <Trash2 className="size-4" aria-hidden />
                      </IconButton>
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
            {targets.length > 0 && (
              <Card className={cx(PAD, "space-y-4")}>
                <CardTitle title={t("backup.runNow")} description={t("backup.runNowIntro")} />
                <Field label={t("backup.location")}>{(f) => <TargetSelect {...f} targets={targets} value={targetId} onChange={setPicked} />}</Field>
                {error && <Alert tone="bad">{error}</Alert>}
                {ended && <Alert tone={ended.status === "success" ? "ok" : "bad"}>{t(ended.status === "success" ? "backup.runOk" : "backup.runFailed", { name: ended.targetName, reason: ended.error })}</Alert>}
                <div className="flex flex-wrap gap-2.5">
                  <Button loading={runs.running} onClick={() => void start("full")}>
                    {t(runs.running ? "backup.statuses.running" : "backup.kinds.full")}
                  </Button>
                  <Button variant="secondary" disabled={runs.running} onClick={() => void start("incremental")}>
                    {t("backup.kinds.incremental")}
                  </Button>
                </div>
              </Card>
            )}
            <RestoreCard targets={targets} lastError={runs.restoreError} onFailed={() => void loadRuns().catch(() => undefined)} />
          </div>
          <ScheduleCard targets={targets} form={schedule} />
          <div className="xl:col-span-2">
            <HistoryCard runs={runs.runs} />
          </div>
        </div>
      )}
      {targets && schedule.draft && <SaveBar form={schedule} />}

      {editing && (
        <TargetDialog
          initial={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            load();
          }}
        />
      )}
      {removing && (
        <ConfirmDialog
          title={t("backup.removeTarget", { name: removing.name })}
          action={t("common.delete")}
          onClose={() => setRemoving(null)}
          onConfirm={async () => {
            await del(`/api/backup/targets/${removing.id}`);
            load();
          }}
        >
          {t("backup.removeHint")}
        </ConfirmDialog>
      )}
    </>
  );
}

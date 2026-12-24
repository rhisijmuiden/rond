import { useState } from "react";
import { useTranslation } from "react-i18next";
import { get, post, put } from "./api";
import { useErrorText } from "./errors";
import { useSession, type Channel, type UpdateCheck, type UpdateSettings } from "./session";

const RESTART_LIMIT_MS = 10 * 60_000;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Checking for updates, installing them and picking the channel. Used by the Info dialog and the Updates page. */
export function useUpdater() {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const { info, update, setUpdate, refresh } = useSession();
  const [busy, setBusy] = useState<"check" | "install" | "settings" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async (what: NonNullable<typeof busy>, fn: () => Promise<void>) => {
    setBusy(what);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  const check = () => run("check", async () => setUpdate({ lastCheck: await post<UpdateCheck>("/api/system/update/check") }));

  const saveSettings = async (patch: { channel?: Channel; autoCheck?: boolean }) => {
    const { channel, autoCheck } = { ...update!.settings, ...patch };
    setUpdate({ settings: await put<UpdateSettings>("/api/system/update/settings", { channel, autoCheck }) });
  };
  /** The other channel has other releases, so look there right away. */
  const setChannel = (channel: Channel) =>
    run("settings", async () => {
      await saveSettings({ channel });
      setUpdate({ lastCheck: null });
      setUpdate({ lastCheck: await post<UpdateCheck>("/api/system/update/check") });
      await refresh();
    });
  const setAutoCheck = (autoCheck: boolean) => run("settings", () => saveSettings({ autoCheck }));

  /** The server installs the package and restarts; the page reloads once it answers with another version. */
  const install = () =>
    run("install", async () => {
      await post("/api/system/update/apply");
      const started = Date.now();
      while (Date.now() - started < RESTART_LIMIT_MS) {
        await wait(3000);
        const health = await get<{ version: string }>("/api/system/health").catch(() => null);
        if (health && health.version !== info?.version) {
          window.location.reload();
          return;
        }
      }
      await refresh();
      setError(t("updates.tookTooLong"));
    });

  return { info, update, busy, error, check, setChannel, setAutoCheck, install };
}

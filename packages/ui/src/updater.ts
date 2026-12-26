import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { get, post, put } from "./api";
import { useErrorText } from "./errors";
import { isInstalling, untilInstalled } from "./installing";
import { useSession, type Channel, type UpdateCheck, type UpdateInfo, type UpdateSettings } from "./session";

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

  /** The server restarts for the new version. The page loads again once it answers with that. */
  const follow = async () => {
    const now = await untilInstalled(info!.version);
    if (now === "restarted") return window.location.reload();
    // After a restart the server has not looked for updates yet, but what is on this page is still so.
    if (now) return setUpdate({ ...now, lastCheck: now.lastCheck ?? update!.lastCheck });
    await refresh();
    setError(t("updates.tookTooLong"));
  };
  const install = () =>
    run("install", async () => {
      await post("/api/system/update/apply").catch(async (e: unknown) => {
        // Somebody else was first, or the answer got lost because fetching the package took long.
        const now = await get<UpdateInfo>("/api/system/update").catch(() => null);
        if (!now || !isInstalling(now)) throw e;
      });
      await follow();
    });
  /** Started by somebody else, or by this page before it was loaded again. */
  const running = !!update && isInstalling(update);
  useEffect(() => {
    if (running && !busy) void run("install", follow);
  }, [running]);

  return { info, update, busy, error, check, setChannel, setAutoCheck, install };
}

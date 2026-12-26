import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { get } from "./api";
import { Alert, Button, LoadFailed, Loading, cx, type Tone } from "./components/ui";
import { editsIn, saveEdits } from "./edits";
import { useErrorText } from "./errors";
import { unsaved } from "./sending";
import { takesRoom } from "./takesRoom";

export interface Result {
  tone: Tone;
  text: string;
}

interface FormOptions<T> {
  /** Drops what the server only sends. */
  toPayload?: (draft: T) => object;
  /** Fields that say one thing, such as a server and its password: see `editsIn`. */
  together?: (keyof T)[];
  onSaved?: () => unknown;
}

/** Loads a settings object, keeps the edited copy and stores it. */
export function useSettingsForm<T extends object>(url: string, { toPayload = (d) => d, together, onSaved }: FormOptions<T> = {}) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const [saved, setSaved] = useState<T | null>(null);
  const [draft, setDraft] = useState<T | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);

  const load = useCallback(() => {
    setFailed(false);
    get<T>(url).then(
      (data) => {
        setSaved(data);
        setDraft({ ...data, ...unsaved.get(url) });
      },
      () => setFailed(true),
    );
  }, [url]);
  useEffect(load, [load]);

  /** Runs a call behind a button and puts the outcome in the save bar. */
  const run = async (name: string, fn: () => Promise<Result>) => {
    setBusy(name);
    setResult(null);
    try {
      setResult(await fn());
    } catch (e) {
      setResult({ tone: "bad", text: errorText(e) });
    } finally {
      setBusy(null);
    }
  };
  const edits = saved && draft ? editsIn(saved, draft, together) : {};
  const dirty = Object.keys(edits).length > 0;
  const save = () =>
    run("save", async () => {
      const data = await saveEdits(url, edits, toPayload);
      setSaved(data);
      setDraft((now) => ({ ...data, ...editsIn(draft!, now!) })); // somebody can be typing again already
      onSaved?.();
      return { tone: "ok", text: t("common.saved") };
    });
  const change = (patch: Partial<T>) => {
    setDraft((d) => d && { ...d, ...patch });
    setResult(null);
  };
  // Whoever walks to another page to look something up finds it back.
  useEffect(() => {
    if (dirty) unsaved.set(url, edits);
    else if (saved) unsaved.delete(url);
  }, [saved, draft]);
  const placeholder: ReactNode = failed ? <LoadFailed onRetry={load} /> : <Loading />;
  return { saved, draft, change, dirty, busy, result, run, save, payload: () => toPayload(draft!), placeholder };
}

const room = takesRoom("--save-bar", 24);

/** Stays at the bottom of the window, so Save and what came of it are always in sight. */
export function SaveBar({ form, children }: { form: Pick<ReturnType<typeof useSettingsForm>, "dirty" | "busy" | "result" | "save">; /** Other buttons, e.g. a test. */ children?: ReactNode }) {
  const { t } = useTranslation();
  const { dirty, busy, result, save } = form;
  return (
    <div ref={room} className="sticky bottom-3 z-10 order-last mt-5 flex flex-wrap items-center gap-x-4 gap-y-3 rounded-lg border border-line bg-surface p-3 shadow-float md:pl-5">
      <div className={cx("min-w-0 flex-1 max-md:basis-full", !dirty && !result && "max-md:hidden")} aria-live="polite">
        {result && (
          <Alert tone={result.tone} className="py-2">
            {result.text}
          </Alert>
        )}
        {(dirty || !result) && <p className={cx("text-small text-muted max-md:px-1", result && "mt-1.5")}>{t(dirty ? "common.unsaved" : "common.allSaved")}</p>}
      </div>
      <div className="flex flex-wrap gap-2.5 max-md:w-full max-md:*:flex-1">
        {children}
        <Button loading={busy === "save"} disabled={!dirty || !!busy} onClick={() => void save()}>
          {t("common.save")}
        </Button>
      </div>
    </div>
  );
}

import { Alert, ApiError, Button, ConfirmDialog, Dialog, Field, Input, Select, Switch, cx, del, get, hasRole, intoSight, patch, post, refreshLive, setLive, useErrorText, useLive, useSaving, useSession } from "@rond/ui";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ICONS, MAX, type Software } from "../../shared/software/contract";
import type { Category } from "../contract";
import { addressOf } from "../handbook/links";
import { useNameOf } from "../tickets/parts";
import { SOFTWARE, isAdded } from "./ideas";
import { PICTURES } from "./parts";

type Values = Pick<Software, "name" | "about" | "icon" | "url" | "categoryId" | "archived">;
const EMPTY: Values = { name: "", about: "", icon: "app", url: "", categoryId: null, archived: false };
/** "Software bug" of a new installation, whatever it is called by now. */
const BUGS = 5;

/** `software` is null for a new one. */
export function SoftwareDialog({ software, onClose }: { software: Software | null; onClose: () => void }) {
  const { t } = useTranslation();
  const { user } = useSession();
  const nameOf = useNameOf();
  const errorText = useErrorText();
  const categories = useLive<{ categories: Category[] }>("/api/categories").data?.categories ?? [];
  const { busy, error, save } = useSaving({ title: software?.name ?? t("software.add"), text: "sending.notDone" });
  /** What was changed here. The rest follows the list: a colleague can change it while this is open. */
  const [changed, setChanged] = useState<Partial<Values>>({});
  const [missing, setMissing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const first = software ? {} : { categoryId: categories.find((c) => c.id === BUGS)?.id ?? null };
  const now: Values = { ...EMPTY, ...first, ...software, ...changed };
  const put = (values: Partial<Values>) => setChanged({ ...changed, ...values });
  const show = (answer: unknown) => {
    setLive(SOFTWARE, answer);
    void Promise.all([refreshLive("/api/tickets"), refreshLive("/api/proposals")]); // its name stands there too
  };
  const submit = () => {
    setMissing(now.name.trim().length < 2);
    if (now.name.trim().length < 2) return;
    void save(async () => {
      const { archived: _, ...fresh } = now;
      const values = { ...(software ? changed : fresh), ...(changed.url !== undefined && { url: changed.url.trim() && addressOf(changed.url) }) };
      if (software) return void (Object.keys(values).length && show(await patch(`${SOFTWARE}/${software.id}`, values)), onClose());
      try {
        show(await post(SOFTWARE, values));
      } catch (error) {
        // The press before this one can have worked, and only its answer got lost.
        const list = error instanceof ApiError && error.code === "software_name_taken" ? await get<{ software: Software[] }>(SOFTWARE) : null;
        if (!list || !isAdded(list.software, { ...fresh, ...values })) throw error;
        show(list);
      }
      onClose();
    });
  };
  const wrong = error instanceof ApiError ? error.code : "";
  return (
    <Dialog
      title={t(software ? "software.edit" : "software.add")}
      busy={busy}
      onClose={onClose}
      onSubmit={submit}
      footer={
        <>
          {software && hasRole(user, "admin") && <Button variant="ghost" className="mr-auto -ml-4.5 text-bad!" disabled={busy} onClick={() => setRemoving(true)}>{t("common.delete")}</Button>}
          <Button variant="secondary" disabled={busy} onClick={onClose}>{t("common.cancel")}</Button>
          <Button type="submit" loading={busy}>{t(software ? "common.save" : "common.add")}</Button>
        </>
      }
    >
      <fieldset disabled={busy} className="min-w-0 space-y-5">
        {!!error && wrong !== "software_name_taken" && wrong !== "address_invalid" && <Alert ref={intoSight} tone="bad">{errorText(error)}</Alert>}
        <Field label={t("software.form.name")} error={missing ? t("projects.needName") : wrong === "software_name_taken" && errorText(error)}>
          {(f) => <Input {...f} maxLength={MAX.name} autoComplete="off" value={now.name} onChange={(e) => (put({ name: e.target.value }), setMissing(false))} />}
        </Field>
        <Field label={t("software.form.about")} hint={t("software.form.aboutHint")} optional>
          {(f) => <Input {...f} maxLength={MAX.about} autoComplete="off" value={now.about} onChange={(e) => put({ about: e.target.value })} />}
        </Field>
        <fieldset>
          <legend className="mb-1.5 font-semibold">{t("software.form.icon")}</legend>
          <div className="flex flex-wrap gap-2">
            {ICONS.map((icon) => {
              const Picture = PICTURES[icon];
              const on = icon === now.icon;
              return (
                <label key={icon} title={t(`software.icons.${icon}`)} className={cx("relative grid size-12 cursor-pointer place-items-center rounded-lg border transition-colors has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-(--ui-focus) forced-colors:has-checked:outline-3", on ? "border-transparent bg-brand text-white" : "border-line bg-surface hover:border-brand-light")}>
                  <input type="radio" name="icon" checked={on} onChange={() => put({ icon })} aria-label={t(`software.icons.${icon}`)} className="sr-only" />
                  <Picture className="size-6" strokeWidth={1.8} aria-hidden />
                </label>
              );
            })}
          </div>
        </fieldset>
        <Field label={t("software.form.url")} error={wrong === "address_invalid" && errorText(error)} optional>
          {(f) => <Input {...f} inputMode="url" autoCapitalize="none" autoComplete="off" spellCheck={false} maxLength={MAX.url} placeholder="https://" className="font-mono" value={now.url} onChange={(e) => put({ url: e.target.value })} />}
        </Field>
        <Field label={t("software.form.category")} hint={t("software.form.categoryHint")}>
          {(f) => (
            <Select {...f} value={categories.some((c) => c.id === now.categoryId) ? now.categoryId! : ""} onChange={(e) => put({ categoryId: Number(e.target.value) || null })}>
              <option value="">{t("software.form.noCategory")}</option>
              {categories.map((c) => <option key={c.id} value={c.id}>{nameOf(c.name)}</option>)}
            </Select>
          )}
        </Field>
        {software && <Switch checked={!now.archived} onChange={(on) => put({ archived: !on })} label={t("software.form.inUse")} description={t("software.form.inUseText")} />}
      </fieldset>
      {removing && (
        <ConfirmDialog title={t("projects.form.deleteTitle", { name: software!.name })} action={t("common.delete")} onClose={() => setRemoving(false)} onConfirm={async () => (show(await del(`${SOFTWARE}/${software!.id}`)), onClose())}>
          {t("software.deleteText")}
        </ConfirmDialog>
      )}
    </Dialog>
  );
}

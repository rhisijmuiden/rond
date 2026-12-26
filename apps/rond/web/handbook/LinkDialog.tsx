import { Alert, ApiError, Button, Dialog, Field, Input, More, Select, Tick, hasRole, intoSight, useErrorText, useLive, useSaving, useSession } from "@rond/ui";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { Handbook, HandbookCategory, Link } from "../../shared/handbook/contract";
import { useNameOf } from "../tickets/parts";
import { HANDBOOK } from "./actions";
import { addressOf, isOurs } from "./links";
import { groupsOf, inOrder } from "./list";
import { SecretWarning } from "./parts";

export type LinkValues = Omit<Link, "id" | "changed">;
const EMPTY: LinkValues = { categoryId: 0, name: "", url: "", purpose: "", alsoCalled: "", onlyHere: false, articleId: null };

interface Props {
  /** null: a new one. */
  link: Link | null;
  categories: HandbookCategory[];
  onClose: () => void;
  /** Gets only what was changed. For a new one that is everything. */
  onSave: (values: Partial<LinkValues>) => Promise<void>;
  onDelete: () => void;
}

export function LinkDialog({ link, categories, onClose, onSave, onDelete }: Props) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const nameOf = useNameOf();
  const { user } = useSession();
  const { data: book } = useLive<Handbook>(HANDBOOK);
  const { busy, error, save } = useSaving({ title: t(link ? "links.edit" : "links.add", { name: link?.name }), text: "sending.notDone" });
  /** What was changed here. The rest follows the list: others can change it while this is open. */
  const [changed, setChanged] = useState<Partial<LinkValues>>({});
  /** The address when the cursor left the field: halfway a name anything looks like an address of our own. */
  const [typed, setTyped] = useState("");
  const now = { ...EMPTY, ...link, ...changed };
  const ticked = changed.onlyHere === undefined && isOurs(typed);
  const put = (values: Partial<LinkValues>) => setChanged({ ...changed, ...values });
  const submit = () =>
    save(async () => {
      const onlyHere = changed.onlyHere ?? (now.onlyHere || (changed.url !== undefined && isOurs(changed.url)));
      await onSave({ ...(link ? changed : now), onlyHere, ...(changed.url !== undefined && { url: addressOf(changed.url) }) });
      onClose();
    });
  const isWrong = error instanceof ApiError && error.code === "address_invalid";
  return (
    <Dialog
      title={t(link ? "links.editTitle" : "links.add")}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={
        <>
          {link && hasRole(user, "admin") && (
            <Button variant="ghost" className="mr-auto -ml-4.5 text-bad!" disabled={busy} onClick={onDelete}>
              {t("common.delete")}
            </Button>
          )}
          <Button variant="secondary" disabled={busy} onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" loading={busy} disabled={!now.url.trim() || !now.name.trim() || !now.categoryId}>
            {t(link ? "common.save" : "common.add")}
          </Button>
        </>
      }
    >
      <fieldset disabled={busy} className="min-w-0 space-y-4">
        {!!error && !isWrong && (
          <Alert ref={intoSight} tone="bad">
            {errorText(error)}
          </Alert>
        )}
        <Field label={t("links.address")} error={isWrong && errorText(error)}>
          {(f) => (
            <Input
              {...f}
              inputMode="url"
              autoCapitalize="none"
              autoComplete="off"
              spellCheck={false}
              maxLength={2000}
              placeholder="https://"
              className="font-mono text-[0.9375rem]! max-md:text-base!"
              value={now.url}
              onChange={(e) => put({ url: e.target.value })}
              onBlur={(e) => setTyped(changed.url === undefined ? "" : e.target.value)}
            />
          )}
        </Field>
        <Field label={t("links.name")}>{(f) => <Input {...f} maxLength={80} autoComplete="off" value={now.name} onChange={(e) => put({ name: e.target.value })} />}</Field>
        <Field label={t("links.purpose")}>{(f) => <Input {...f} maxLength={200} autoComplete="off" placeholder={t("links.oneLine")} value={now.purpose} onChange={(e) => put({ purpose: e.target.value })} />}</Field>
        <SecretWarning text={`${now.name}\n${now.purpose}\n${now.url}`} />
        <Field label={t("handbook.write.category")}>
          {(f) => (
            <Select {...f} value={now.categoryId || ""} onChange={(e) => put({ categoryId: Number(e.target.value) })}>
              {!link && <option value="">{t("handbook.write.pickCategory")}</option>}
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {nameOf(c.name)}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Tick checked={now.onlyHere || ticked} onChange={(onlyHere) => put({ onlyHere })} label={t("links.onlyHere")} description={t(ticked ? "links.onlyHereAuto" : "links.onlyHereHint")} />
        <More title={t("links.more")}>
          <div className="space-y-4">
            <Field label={t("handbook.alsoCalled")} hint={t("handbook.write.alsoCalledHint")}>
              {(f) => <Input {...f} maxLength={200} autoComplete="off" value={now.alsoCalled} onChange={(e) => put({ alsoCalled: e.target.value })} />}
            </Field>
            <Field label={t("links.article")}>
              {(f) => (
                <Select {...f} disabled={!book} value={now.articleId ?? ""} onChange={(e) => put({ articleId: Number(e.target.value) || null })}>
                  <option value="">{t("links.noArticle")}</option>
                  {groupsOf(categories, inOrder(book?.articles ?? []).filter(({ id, archived }) => !archived || id === now.articleId)).map(({ category, items }) => (
                    <optgroup key={category.id} label={nameOf(category.name)}>
                      {items.map(({ id, title }) => (
                        <option key={id} value={id}>
                          {title}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </Select>
              )}
            </Field>
          </div>
        </More>
      </fieldset>
    </Dialog>
  );
}

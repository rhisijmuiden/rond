import { Alert, Button, Card, ConfirmDialog, Dialog, Field, IconButton, Input, LoadFailed, Loading, PageHeader, Reorder, currentLanguage, del, intoSight, post, put, refreshLive, useErrorText, useInOrder, useLive, useSaving } from "@rond/ui";
import { Pencil, Plus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { Handbook, HandbookCategory, Links, Name } from "../../shared/handbook/contract";
import { HANDBOOK } from "../handbook/actions";
import { CATEGORIES, FirstCategories } from "../handbook/FirstCategories";
import { useNameOf } from "../tickets/parts";

function CategoryDialog({ category, isEmpty, onClose, onSave, onDelete }: { category: HandbookCategory | null; /** Only then it can go. */ isEmpty: boolean; onClose: () => void; onSave: (name: Name) => Promise<void>; onDelete: () => void }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const nameOf = useNameOf();
  const { busy, error, save } = useSaving({ title: t(category ? "categories.edit" : "categories.add", { name: category && nameOf(category.name) }), text: "sending.notDone" });
  const [typed, setTyped] = useState<Partial<Name>>({});
  const name = { en: "", nl: "", ...category?.name, ...typed };
  const languages = currentLanguage() === "nl" ? (["nl", "en"] as const) : (["en", "nl"] as const);
  const submit = () =>
    save(async () => {
      await onSave(name);
      onClose();
    });
  return (
    <Dialog
      title={t(category ? "categories.editTitle" : "categories.add")}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={
        <>
          {category && isEmpty && (
            <Button variant="ghost" className="mr-auto -ml-4.5 text-bad!" disabled={busy} onClick={onDelete}>
              {t("common.delete")}
            </Button>
          )}
          <Button variant="secondary" disabled={busy} onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" loading={busy} disabled={!name.en.trim() && !name.nl.trim()}>
            {t(category ? "common.save" : "common.add")}
          </Button>
        </>
      }
    >
      <fieldset disabled={busy} className="min-w-0 space-y-4">
        {!!error && (
          <Alert ref={intoSight} tone="bad">
            {errorText(error)}
          </Alert>
        )}
        {languages.map((lang) => (
          <Field key={lang} label={t(`categories.name.${lang}`)}>
            {(f) => <Input {...f} lang={lang} maxLength={60} autoComplete="off" value={name[lang]} onChange={(e) => setTyped({ ...typed, [lang]: e.target.value })} />}
          </Field>
        ))}
        <p className="-mt-2 text-small text-muted">{t("categories.nameHint")}</p>
      </fieldset>
    </Dialog>
  );
}

/** The main categories of the handbook and the links, in the order in which everybody sees them. */
export function HandbookSettingsPage() {
  const { t } = useTranslation();
  const nameOf = useNameOf();
  const errorText = useErrorText();
  const inOrder = useInOrder();
  const { data: book, error, refresh } = useLive<Handbook>(HANDBOOK);
  const { data: web } = useLive<Links>("/api/links");
  const [problem, setProblem] = useState<string | null>(null);
  /** The number of the category that is open. */
  const [editing, setEditing] = useState<number | "new" | null>(null);
  const [removing, setRemoving] = useState<HandbookCategory | null>(null);
  /** The order somebody just made, as long as the server does not know it yet. */
  const [order, setOrder] = useState<HandbookCategory[] | null>(null);

  /** A call that failed can have arrived all the same. */
  const save = (call: () => Promise<unknown>) => inOrder(call).then(() => undefined).finally(() => refreshLive("/api/"));
  const reorder = (categories: HandbookCategory[]) => {
    setOrder(categories);
    setProblem(null);
    void save(() => put(`${CATEGORIES}/order`, { ids: categories.map(({ id }) => id) }))
      .catch((e: unknown) => setProblem(errorText(e)))
      .then(() => setOrder((now) => (now === categories ? null : now)));
  };
  const countOf = (items: { categoryId: number }[] | undefined, { id }: HandbookCategory) => items?.filter(({ categoryId }) => categoryId === id).length ?? 0;
  const open = book?.categories.find(({ id }) => id === editing) ?? null;
  return (
    <>
      <PageHeader
        title={t("handbook.title")}
        description={t("handbook.settings")}
        actions={
          <Button icon={<Plus className="size-4" aria-hidden />} disabled={!book} onClick={() => setEditing("new")}>
            {t("categories.add")}
          </Button>
        }
      />
      {!book ? (
        error ? (
          <LoadFailed onRetry={refresh} />
        ) : (
          <Loading />
        )
      ) : book.categories.length === 0 ? (
        <FirstCategories />
      ) : (
        <>
          {problem && (
            <Alert ref={intoSight} tone="bad" className="mb-4">
              {problem}
            </Alert>
          )}
          <Card className="overflow-hidden">
            <Reorder items={order ?? book.categories} keyOf={({ id }) => id} nameOf={({ name }) => nameOf(name)} onOrder={reorder}>
              {(category) => {
                const name = nameOf(category.name);
                const other = category.name[currentLanguage() === "nl" ? "en" : "nl"];
                return (
                  <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 py-2.5 pr-1.5 pl-2">
                    <div className="min-w-0 flex-1 [overflow-wrap:anywhere] max-md:basis-full">
                      <p className="font-semibold">{name}</p>
                      {other !== name && <p className="text-small text-muted">{other}</p>}
                    </div>
                    <span className="flex flex-wrap gap-x-4 text-small text-muted">
                      <span className="whitespace-nowrap">{t("handbook.articles", { count: countOf(book.articles, category) })}</span>
                      {web && <span className="whitespace-nowrap md:min-w-14 md:text-right">{t("handbook.links", { count: countOf(web.links, category) })}</span>}
                    </span>
                    <IconButton label={t("categories.edit", { name })} onClick={() => setEditing(category.id)} className="max-md:-my-2 max-md:ml-auto">
                      <Pencil className="size-4" aria-hidden />
                    </IconButton>
                  </div>
                );
              }}
            </Reorder>
          </Card>
        </>
      )}
      {(open || (book && editing === "new")) && (
        <CategoryDialog
          category={open}
          isEmpty={!!open && !!web && countOf(book!.articles, open) + countOf(web.links, open) === 0}
          onClose={() => setEditing(null)}
          onDelete={() => {
            setEditing(null);
            setRemoving(open);
          }}
          onSave={(name) => save(() => (open ? put(`${CATEGORIES}/${open.id}`, { name }) : post(CATEGORIES, { names: [name] })))}
        />
      )}
      {removing && (
        <ConfirmDialog title={t("categories.delete", { name: nameOf(removing.name) })} action={t("common.delete")} onClose={() => setRemoving(null)} onConfirm={() => save(() => del(`${CATEGORIES}/${removing.id}`))}>
          {t("handbook.categoryEmpty")}
        </ConfirmDialog>
      )}
    </>
  );
}

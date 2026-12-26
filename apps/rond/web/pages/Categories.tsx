import { Alert, Button, Card, ConfirmDialog, Dialog, Field, IconButton, Input, LoadFailed, Loading, PageHeader, Reorder, Tick, currentLanguage, del, intoSight, post, put, refreshLive, setLive, useErrorText, useInOrder, useLive, useSaving } from "@rond/ui";
import { Archive, ArchiveRestore, Pencil, Plus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { CategoriesAdmin, CategorySettings, Person } from "../contract";
import { Faces, useListOf, useNameOf } from "../tickets/parts";

const URL = "/api/settings/categories";

interface DialogProps {
  /** null: a new one. */
  category: CategorySettings | null;
  staff: CategoriesAdmin["staff"];
  onClose: () => void;
  /** Gets only what was touched. For a new one that is everything. */
  onSave: (values: Partial<CategorySettings>) => Promise<void>;
  onDelete: () => void;
}

function CategoryDialog({ category, staff, onClose, onSave, onDelete }: DialogProps) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const nameOf = useNameOf();
  const { busy, error, save } = useSaving({ title: t(category ? "categories.edit" : "categories.add", { name: category && nameOf(category.name) }), text: "sending.notDone" });
  /** What was typed and ticked here. The rest follows the list: others can change it while this is open. */
  const [typed, setTyped] = useState<Partial<CategorySettings["name"]>>({});
  const [ticked, setTicked] = useState<Record<number, boolean>>({});
  const name = { en: "", nl: "", ...category?.name, ...typed };
  const fixerIds = staff.map((p) => p.id).filter((id) => ticked[id] ?? category?.fixerIds.includes(id));
  const touched = (values: object) => !category || Object.keys(values).length > 0;
  const languages = currentLanguage() === "nl" ? (["nl", "en"] as const) : (["en", "nl"] as const);
  // Without a mail address nobody could tell them about a report. Who is in it or ticked stays here, so that can be changed.
  const people = staff.filter((p) => p.reachable || fixerIds.includes(p.id) || category?.fixerIds.includes(p.id));
  const submit = () =>
    save(async () => {
      await onSave({ ...(touched(typed) && { name }), ...(touched(ticked) && { fixerIds }) });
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
          {category?.tickets === 0 && (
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
      <fieldset disabled={busy} className="min-w-0 space-y-5">
        {!!error && (
          <Alert ref={intoSight} tone="bad">
            {errorText(error)}
          </Alert>
        )}
        <div className="grid gap-4 md:grid-cols-2">
          {languages.map((lang) => (
            <Field key={lang} label={t(`categories.name.${lang}`)}>
              {(f) => <Input {...f} lang={lang} maxLength={60} autoComplete="off" value={name[lang]} onChange={(e) => setTyped({ ...typed, [lang]: e.target.value })} />}
            </Field>
          ))}
          <p className="text-small text-muted md:col-span-2 md:-mt-2">{t("categories.nameHint")}</p>
        </div>
        <fieldset>
          <legend className="font-semibold">{t("categories.who")}</legend>
          <p className="mt-0.5 mb-2.5 text-small text-muted">{t(people.length > 0 ? "categories.whoHint" : "team.alone")}</p>
          <div className="grid gap-2 md:grid-cols-2">
            {people.map((p) => (
              <Tick key={p.id} checked={fixerIds.includes(p.id)} onChange={(on) => setTicked({ ...ticked, [p.id]: on })} label={p.name} description={!p.reachable && t("people.emailHint")} />
            ))}
          </div>
        </fieldset>
      </fieldset>
    </Dialog>
  );
}

/** Name, who gets the reports, and what an administrator can do with it. In one line where the list is wide enough. */
function Row({ category, staff, onEdit, onArchive }: { category: CategorySettings; staff: Person[]; onEdit: () => void; onArchive: () => void }) {
  const { t } = useTranslation();
  const nameOf = useNameOf();
  const listOf = useListOf();
  const name = nameOf(category.name);
  const other = category.name[currentLanguage() === "nl" ? "en" : "nl"];
  const people = staff.filter((p) => category.fixerIds.includes(p.id));
  return (
    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-1.5 py-2.5 pr-1.5 pl-2 @min-[44rem]:grid @min-[44rem]:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_5rem_auto]">
      <div className="w-full [overflow-wrap:anywhere]">
        <p className="font-semibold">{name}</p>
        {other !== name && <p className="text-small text-muted">{other}</p>}
      </div>
      <div className="flex w-full items-center gap-2.5 text-small [overflow-wrap:anywhere]">
        {people.length > 0 ? (
          <>
            <span className="max-md:hidden">
              <Faces people={people} className="size-7 text-[0.6875rem]" />
            </span>
            <span className="min-w-0">{listOf(people)}</span>
          </>
        ) : (
          <span className="text-muted">{t("categories.everyone")}</span>
        )}
      </div>
      <span className="text-small whitespace-nowrap text-muted @min-[44rem]:text-right">{t("categories.tickets", { count: category.tickets })}</span>
      <div className="ml-auto flex @max-[44rem]:-my-2">
        <IconButton label={t("categories.edit", { name })} onClick={onEdit}>
          <Pencil className="size-4" aria-hidden />
        </IconButton>
        <IconButton label={t(category.archived ? "categories.restore" : "categories.archive", { name })} onClick={onArchive}>
          {category.archived ? <ArchiveRestore className="size-4" aria-hidden /> : <Archive className="size-4" aria-hidden />}
        </IconButton>
      </div>
    </div>
  );
}

/** What people can report about, in the order they see it, and who gets those reports. */
export function CategoriesPage() {
  const { t } = useTranslation();
  const nameOf = useNameOf();
  const errorText = useErrorText();
  const inOrder = useInOrder();
  const { data, error, refresh } = useLive<CategoriesAdmin>(URL);
  const [problem, setProblem] = useState<string | null>(null);
  /** The id of the category that is open. */
  const [editing, setEditing] = useState<number | "new" | null>(null);
  const [removing, setRemoving] = useState<CategorySettings | null>(null);
  /** The order somebody just made, as long as the server does not know it yet. */
  const [order, setOrder] = useState<CategorySettings[] | null>(null);

  /** Every call answers with the whole list as it is now. One that failed can have arrived all the same. */
  const save = async (call: () => Promise<CategoriesAdmin>) => {
    const answer = await inOrder(call).catch((e: unknown) => {
      void refresh();
      throw e;
    });
    if (!answer) return;
    setLive(URL, answer);
    void refreshLive("/api/", URL);
  };
  const attempt = (call: () => Promise<CategoriesAdmin>) => {
    setProblem(null);
    return save(call).catch((e: unknown) => setProblem(errorText(e)));
  };

  const active = order ?? data?.categories.filter((c) => !c.archived) ?? [];
  const archived = data?.categories.filter((c) => c.archived) ?? [];
  const open = data?.categories.find((c) => c.id === editing) ?? null;
  const reorder = (categories: CategorySettings[]) => {
    setOrder(categories);
    void attempt(() => put(`${URL}/order`, { ids: [...categories, ...archived].map((c) => c.id) })).then(() => setOrder((now) => (now === categories ? null : now)));
  };
  const row = (category: CategorySettings) => (
    <Row
      category={category}
      staff={data!.staff}
      onEdit={() => setEditing(category.id)}
      onArchive={() => void attempt(() => put(`${URL}/${category.id}`, { archived: !category.archived }))}
    />
  );

  return (
    <>
      <PageHeader
        title={t("categories.title")}
        description={t("categories.intro")}
        actions={
          <Button icon={<Plus className="size-4" aria-hidden />} disabled={!data} onClick={() => setEditing("new")}>
            {t("categories.add")}
          </Button>
        }
      />
      {!data ? (
        error ? (
          <LoadFailed onRetry={refresh} />
        ) : (
          <Loading />
        )
      ) : (
        <>
          {problem && (
            <Alert ref={intoSight} tone="bad" className="mb-4">
              {problem}
            </Alert>
          )}
          <Card className="@container overflow-hidden">
            <Reorder items={active} keyOf={(c) => c.id} nameOf={(c) => nameOf(c.name)} onOrder={reorder}>
              {row}
            </Reorder>
          </Card>
          <p className="mt-3 max-w-prose text-small text-muted">{t("categories.hint")}</p>
          {archived.length > 0 && (
            <section className="mt-8">
              <h2 className="text-lg leading-snug tracking-tight">{t("categories.archived")}</h2>
              <p className="mt-1 mb-3 max-w-prose text-small text-muted">{t("categories.archivedHint")}</p>
              <Card className="@container">
                <ul>
                  {archived.map((c) => (
                    <li key={c.id} className="flex border-b border-line pl-3 last:border-b-0">
                      {row(c)}
                    </li>
                  ))}
                </ul>
              </Card>
            </section>
          )}
        </>
      )}
      {(open || (data && editing === "new")) && (
        <CategoryDialog
          category={open}
          staff={data!.staff}
          onClose={() => setEditing(null)}
          onDelete={() => {
            setEditing(null);
            setRemoving(open);
          }}
          onSave={(values) => save(() => (open ? put(`${URL}/${open.id}`, values) : post(URL, values)))}
        />
      )}
      {removing && (
        <ConfirmDialog title={t("categories.delete", { name: nameOf(removing.name) })} action={t("common.delete")} onClose={() => setRemoving(null)} onConfirm={() => save(() => del(`${URL}/${removing.id}`))}>
          {t("categories.deleteText")}
        </ConfirmDialog>
      )}
    </>
  );
}

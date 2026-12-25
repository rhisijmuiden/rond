import { Alert, Button, Card, ConfirmDialog, Dialog, Field, IconButton, Input, LoadFailed, Loading, PageHeader, Reorder, Tick, currentLanguage, del, get, post, put, refreshLive, useErrorText, useInOrder } from "@rond/ui";
import { Archive, ArchiveRestore, Pencil, Plus } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { CategoriesAdmin, CategorySettings, Person } from "../contract";
import { Faces, useListOf, useNameOf } from "../tickets/parts";

const URL = "/api/settings/categories";

interface DialogProps {
  /** null: a new one. */
  category: CategorySettings | null;
  staff: CategoriesAdmin["staff"];
  onClose: () => void;
  onSave: (value: Pick<CategorySettings, "name" | "fixerIds">) => Promise<void>;
  onDelete: () => void;
}

function CategoryDialog({ category, staff, onClose, onSave, onDelete }: DialogProps) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const [name, setName] = useState(category?.name ?? { en: "", nl: "" });
  const [fixerIds, setFixerIds] = useState(category?.fixerIds ?? []);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const languages = currentLanguage() === "nl" ? (["nl", "en"] as const) : (["en", "nl"] as const);
  // Without a mail address nobody could tell them about a report. Who is in it or ticked stays here, so that can be changed.
  const people = staff.filter((p) => p.reachable || fixerIds.includes(p.id) || category?.fixerIds.includes(p.id));
  const save = async () => {
    setBusy(true);
    setProblem(null);
    try {
      await onSave({ name: { en: name.en.trim(), nl: name.nl.trim() }, fixerIds });
      onClose();
    } catch (e) {
      setProblem(errorText(e));
      setBusy(false);
    }
  };
  return (
    <Dialog
      title={t(category ? "categories.editTitle" : "categories.add")}
      onClose={onClose}
      onSubmit={() => void save()}
      footer={
        <>
          {category?.tickets === 0 && (
            <Button variant="ghost" className="mr-auto -ml-4.5 text-bad!" onClick={onDelete}>
              {t("common.delete")}
            </Button>
          )}
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" loading={busy} disabled={!name.en.trim() && !name.nl.trim()}>
            {t(category ? "common.save" : "common.add")}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        {problem && <Alert tone="bad">{problem}</Alert>}
        <div className="grid gap-4 md:grid-cols-2">
          {languages.map((lang) => (
            <Field key={lang} label={t(`categories.name.${lang}`)}>
              {(f) => <Input {...f} lang={lang} maxLength={60} autoComplete="off" value={name[lang]} onChange={(e) => setName({ ...name, [lang]: e.target.value })} />}
            </Field>
          ))}
          <p className="text-[13px] text-muted md:col-span-2 md:-mt-2">{t("categories.nameHint")}</p>
        </div>
        <fieldset>
          <legend className="font-semibold">{t("categories.who")}</legend>
          <p className="mt-0.5 mb-2.5 text-small text-muted">{t(people.length > 0 ? "categories.whoHint" : "team.alone")}</p>
          <div className="grid gap-2 md:grid-cols-2">
            {people.map((p) => (
              <Tick key={p.id} checked={fixerIds.includes(p.id)} onChange={(on) => setFixerIds(on ? [...fixerIds, p.id] : fixerIds.filter((id) => id !== p.id))} label={p.name} description={!p.reachable && t("people.emailHint")} />
            ))}
          </div>
        </fieldset>
      </div>
    </Dialog>
  );
}

/** Name, who gets the reports, and what an administrator can do with it. */
function Row({ category, staff, onEdit, onArchive }: { category: CategorySettings; staff: Person[]; onEdit: () => void; onArchive: () => void }) {
  const { t } = useTranslation();
  const nameOf = useNameOf();
  const listOf = useListOf();
  const name = nameOf(category.name);
  const other = category.name[currentLanguage() === "nl" ? "en" : "nl"];
  const people = staff.filter((p) => category.fixerIds.includes(p.id));
  return (
    <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5 py-2.5 pr-1.5 pl-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_5rem_auto]">
      <div className="min-w-0 [overflow-wrap:anywhere]">
        <p className="font-semibold">{name}</p>
        {other !== name && <p className="text-[13px] text-muted">{other}</p>}
      </div>
      <div className="flex min-w-0 items-center gap-2.5 text-[13px] [overflow-wrap:anywhere] max-lg:col-start-1 max-lg:row-start-2">
        {people.length > 0 ? (
          <>
            <span className="max-md:hidden">
              <Faces people={people} className="size-7 text-[11px]" />
            </span>
            <span className="min-w-0">{listOf(people)}</span>
          </>
        ) : (
          <span className="text-muted">{t("categories.everyone")}</span>
        )}
      </div>
      <span className="text-right text-[13px] whitespace-nowrap text-muted max-lg:col-start-2 max-lg:row-start-2 max-lg:pr-3.5">{t("categories.tickets", { count: category.tickets })}</span>
      <div className="flex max-lg:col-start-2 max-lg:row-start-1">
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
  const [data, setData] = useState<CategoriesAdmin | null>(null);
  const [failed, setFailed] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [editing, setEditing] = useState<CategorySettings | "new" | null>(null);
  const [removing, setRemoving] = useState<CategorySettings | null>(null);

  const load = useCallback(() => {
    setFailed(false);
    get<CategoriesAdmin>(URL).then(setData, () => setFailed(true));
  }, []);
  useEffect(load, [load]);

  /** Every call answers with the whole list as it is now. */
  const save = async (call: () => Promise<CategoriesAdmin>) => {
    const answer = await inOrder(call);
    if (!answer) return;
    setData(answer);
    void refreshLive("/api/");
  };
  const attempt = (call: () => Promise<CategoriesAdmin>) => {
    setProblem(null);
    return save(call).catch((e: unknown) => {
      setProblem(errorText(e));
      load();
    });
  };

  const active = data?.categories.filter((c) => !c.archived) ?? [];
  const archived = data?.categories.filter((c) => c.archived) ?? [];
  const reorder = (categories: CategorySettings[]) => {
    const all = [...categories, ...archived];
    setData({ ...data!, categories: all });
    void attempt(() => put(`${URL}/order`, { ids: all.map((c) => c.id) }));
  };
  const row = (category: CategorySettings) => (
    <Row
      category={category}
      staff={data!.staff}
      onEdit={() => setEditing(category)}
      onArchive={() => void attempt(() => put(`${URL}/${category.id}`, { name: category.name, fixerIds: category.fixerIds, archived: !category.archived }))}
    />
  );

  return (
    <>
      <PageHeader
        title={t("categories.title")}
        description={t("categories.intro")}
        actions={
          <Button icon={<Plus className="size-4" aria-hidden />} onClick={() => setEditing("new")}>
            {t("categories.add")}
          </Button>
        }
      />
      {failed ? (
        <LoadFailed onRetry={load} />
      ) : !data ? (
        <Loading />
      ) : (
        <>
          {problem && (
            <Alert tone="bad" className="mb-4">
              {problem}
            </Alert>
          )}
          <Card className="overflow-hidden">
            <Reorder items={active} keyOf={(c) => c.id} nameOf={(c) => nameOf(c.name)} onOrder={reorder}>
              {row}
            </Reorder>
          </Card>
          <p className="mt-3 max-w-prose text-[13px] text-muted">{t("categories.hint")}</p>
          {archived.length > 0 && (
            <section className="mt-8">
              <h2 className="text-lg leading-snug tracking-tight">{t("categories.archived")}</h2>
              <p className="mt-1 mb-3 max-w-prose text-[13px] text-muted">{t("categories.archivedHint")}</p>
              <Card>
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
      {editing && (
        <CategoryDialog
          category={editing === "new" ? null : editing}
          staff={data!.staff}
          onClose={() => setEditing(null)}
          onDelete={() => {
            setEditing(null);
            setRemoving(editing as CategorySettings);
          }}
          onSave={(value) => save(() => (editing === "new" ? post(URL, value) : put(`${URL}/${editing.id}`, { ...value, archived: editing.archived })))}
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

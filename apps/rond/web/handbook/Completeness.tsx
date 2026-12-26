import { Alert, Button, Field, IconButton, Input, del, post, refreshLive, useErrorText } from "@rond/ui";
import { Plus, X } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { ArticleRow, Handbook, Person, ToWrite } from "../../shared/handbook/contract";
import { HANDBOOK, articleUrl } from "./actions";
import { groupsOf, isOld, piecesOf } from "./list";
import { ArticleLink, CheckRing } from "./parts";

/** How many of a list are there at first. */
const FEW = 3;
const ITEM = "-mx-2.5 flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-md px-2.5 py-1.5 text-left hover:bg-white/8";

function Part({ title, text, total, children }: { title: string; text: string; total: number; children: (shown: number) => ReactNode }) {
  const { t } = useTranslation();
  const [all, setAll] = useState(false);
  return (
    <div className="min-w-0">
      <h2 className="text-lg leading-snug tracking-tight">{title}</h2>
      <p className="max-w-[46ch] pt-1 pb-2.5 text-sidebar-fg">{text}</p>
      {children(all ? total : FEW)}
      {!all && total > FEW && (
        <button type="button" onClick={() => setAll(true)} className="mt-1 min-h-11 font-semibold underline underline-offset-3">
          {t("handbook.all", { count: total })}
        </button>
      )}
    </div>
  );
}

const Item = ({ title, below }: { title: string; below: string }) => (
  <span className="min-w-0 text-small text-sidebar-fg [overflow-wrap:anywhere]">
    <span className="block text-[0.9375rem] font-semibold text-white">{title}</span>
    {below}
  </span>
);

/** What nobody wrote yet, and a field to add something. */
function ToWriteList({ titles, said, onWrite }: { titles: ToWrite[]; said: Sayings; onWrite: (title: ToWrite) => void }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<unknown>(null);
  const save = async (call: Promise<unknown>) => {
    setProblem(null);
    await call.catch(setProblem);
    await refreshLive(HANDBOOK);
  };
  const add = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    await save(post(`${HANDBOOK}/to-write`, { title: text }).then(() => setText("")));
    setBusy(false);
  };
  return (
    <>
      <Part title={t("handbook.toWrite.title")} text={t("handbook.toWrite.text")} total={titles.length}>
        {(shown) => (
          <ul>
            {titles.slice(0, shown).map((title) => (
              <li key={title.id} className="flex items-center">
                <button type="button" onClick={() => onWrite(title)} className={ITEM}>
                  <Plus className="size-5 shrink-0 text-sidebar-fg" strokeWidth={1.8} aria-hidden />
                  <Item title={title.title} below={t(title.by ? "handbook.toWrite.by" : "handbook.toWrite.bySomebody", { name: title.by && said.nameOf(title.by), ago: said.ago(title.at) })} />
                </button>
                <IconButton label={t("handbook.toWrite.remove", { title: title.title })} onClick={() => void save(del(articleUrl(title.id)))} className="-mr-2.5 text-sidebar-fg! hover:bg-white/8! hover:text-white!">
                  <X className="size-4" aria-hidden />
                </IconButton>
              </li>
            ))}
          </ul>
        )}
      </Part>
      <form onSubmit={(e) => void add(e)} className="mt-3 flex items-end gap-2">
        <Field label={t("handbook.toWrite.what")} className="flex-1">
          {(f) => <Input {...f} maxLength={120} autoComplete="off" value={text} onChange={(e) => setText(e.target.value)} />}
        </Field>
        <Button type="submit" variant="secondary" className="min-h-[46px]! text-fg" loading={busy} disabled={!text.trim()}>
          {t("handbook.toWrite.add")}
        </Button>
      </form>
      {!!problem && (
        <Alert tone="bad" className="mt-3">
          {errorText(problem)}
        </Alert>
      )}
    </>
  );
}

interface Sayings {
  nameOf: (person: Person) => string;
  ago: (iso: string) => string;
}

/** How complete the handbook is: a ring with a piece for every article, what somebody should look at again, and what is not there yet. */
export function Completeness({ book, articles, said, onWrite }: { book: Handbook; /** Without what was put aside, in order. */ articles: ArticleRow[]; said: Sayings; onWrite: (title: ToWrite) => void }) {
  const { t } = useTranslation();
  const old = articles.filter(isOld).sort((a, b) => a.lookedAt.localeCompare(b.lookedAt));
  const checked = articles.length - old.length;
  const total = articles.length;
  return (
    <section aria-label={t("handbook.complete")} className="on-dark grid items-start gap-x-10 gap-y-7 rounded-xl bg-ink p-8 text-white max-md:-mx-4 max-md:rounded-none max-md:px-4 max-md:py-7 md:grid-cols-[160px_minmax(0,1fr)] xl:grid-cols-[188px_minmax(0,1fr)_minmax(0,1fr)]">
      <div className="relative max-md:mx-auto max-md:w-47 md:max-xl:row-span-2">
        <svg viewBox="0 0 200 200" fill="none" role="img" aria-label={t("handbook.ring", { count: checked, total })} className="block w-full forced-color-adjust-none">
          {piecesOf(groupsOf(book.categories, articles).map((group) => group.items)).map(({ item, path }) => (
            <path key={item.id} d={path} className={isOld(item) ? "stroke-sidebar-fg/70 stroke-3" : "stroke-accent stroke-22"} />
          ))}
        </svg>
        <p aria-hidden className="absolute inset-0 grid place-content-center text-center text-small leading-[1.3]">
          <span className="block font-display text-[2.875rem] leading-none font-extrabold">{checked}</span>
          <span>{t("handbook.ofTotal", { total })}</span>
          <span>{t("handbook.checked")}</span>
        </p>
      </div>
      <Part title={t("handbook.look.title")} text={t(old.length > 0 ? "handbook.look.text" : "handbook.look.none")} total={old.length}>
        {(shown) => (
          <ul>
            {old.slice(0, shown).map((article) => (
              <li key={article.id} className="flex">
                <ArticleLink article={article.id} className={ITEM}>
                  <CheckRing since={article.lookedAt} stroke="stroke-sidebar-fg" />
                  <Item title={article.title} below={said.ago(article.lookedAt)} />
                </ArticleLink>
              </li>
            ))}
          </ul>
        )}
      </Part>
      <div className="min-w-0">
        <ToWriteList titles={book.toWrite} said={said} onWrite={onWrite} />
      </div>
    </section>
  );
}

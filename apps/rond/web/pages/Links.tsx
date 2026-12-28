import { Alert, Button, Card, Chip, ConfirmDialog, IconButton, LoadFailed, Loading, copyText, cx, del, post, put, refreshLive, setLive, useLive } from "@rond/ui";
import { House, Pencil } from "lucide-react";
import { useCallback, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Link, Links } from "../../shared/handbook/contract";
import { fold, wordsOf } from "../../shared/handbook/search";
import { HANDBOOK } from "../handbook/actions";
import { daysSince } from "../handbook/dates";
import { FirstCategories } from "../handbook/FirstCategories";
import { LinkDialog, type LinkValues } from "../handbook/LinkDialog";
import { findLinks, shortUrl } from "../handbook/links";
import { byBest, groupsOf, isSameTitle } from "../handbook/list";
import { ArticleLink, Empty, Filter, Filters, Head, Marked, SearchField, useAsked, useSayings } from "../handbook/parts";
import { useNameOf } from "../tickets/parts";

const LINKS = "/api/links";
const WHERE = ["anywhere", "here"] as const;

const ACTION = "min-h-11 items-center font-semibold text-link underline-offset-3 hover:underline max-md:text-[0.9375rem]";

/** A press anywhere in the row opens the link. */
function Row({ link, q, isNew, changed, onEdit }: { link: Link; /** What to mark. */ q: string; /** Somebody just added it. */ isNew: boolean; /** Who changed it, when that was not long ago. */ changed: string | false; onEdit: () => void }) {
  const { t } = useTranslation();
  const address = useRef<HTMLParagraphElement>(null);
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    if (!(await copyText(link.url, address.current!))) return;
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <li className="relative -mx-2 px-2 py-3 hover:bg-surface-2 max-md:not-first:border-t max-md:not-first:border-line md:-mx-3 md:grid md:min-h-16 md:grid-cols-[minmax(0,1fr)_192px] md:items-center md:gap-x-5 md:gap-y-1 md:rounded-md md:px-3 md:py-2 min-[75rem]:grid-cols-[minmax(0,1fr)_188px_216px]">
      <div className="min-w-0 [overflow-wrap:anywhere]">
        <h3 className="flex flex-wrap items-center gap-x-2 text-base font-semibold">
          <a href={link.url} target="_blank" rel="noopener noreferrer" className="text-link underline-offset-3 after:absolute after:inset-0 after:rounded-md hover:underline focus-visible:outline-none focus-visible:after:outline-3 focus-visible:after:-outline-offset-1 focus-visible:after:outline-(--ui-focus)">
            <Marked text={link.name} q={q} />
          </a>
          {isNew && <Chip tone="ok">{t("links.new")}</Chip>}
        </h3>
        {link.purpose && (
          <p className="text-muted">
            <Marked text={link.purpose} q={q} />
          </p>
        )}
        {wordsOf(q).some((word) => fold(link.alsoCalled).includes(word)) && (
          <p className="text-small text-muted">
            <span>{`${t("handbook.alsoCalled")}: `}</span>
            <Marked text={link.alsoCalled} q={q} />
          </p>
        )}
        {changed && <p className="text-small text-muted">{changed}</p>}
      </div>
      <div className="flex min-w-0 flex-wrap gap-x-3.5 gap-y-0.5 max-md:pt-1 md:flex-col">
        <p ref={address} className="line-clamp-2 min-w-0 font-mono text-[0.8125rem] [overflow-wrap:anywhere]">
          <Marked text={shortUrl(link.url)} q={q} />
        </p>
        {link.onlyHere && (
          <p className="flex items-center gap-1.5 text-small text-muted">
            <House className="size-4 shrink-0" strokeWidth={1.8} aria-hidden /> <span>{t("links.onlyHere")}</span>
          </p>
        )}
      </div>
      <div className="pointer-events-none relative z-1 flex items-center gap-x-2 *:pointer-events-auto max-md:gap-x-3 md:max-[75rem]:col-span-2">
        <button type="button" aria-label={`${t(copied ? "common.copied" : "links.copy")}: ${link.name}`} onClick={() => void copy()} className={cx(ACTION, "grid text-left *:[grid-area:1/1]")}>
          {/* Both of them, or the next word would jump aside. */}
          <span className={cx(copied && "invisible")}>{t("links.copy")}</span>
          <span className={cx("text-ok", !copied && "invisible")}>{t("common.copied")}</span>
        </button>
        {link.articleId !== null && (
          <ArticleLink article={link.articleId} aria-label={`${t("handbook.kinds.explanation")}: ${link.name}`} className={cx(ACTION, "inline-flex")}>
            {t("handbook.kinds.explanation")}
          </ArticleLink>
        )}
        <IconButton label={t("links.edit", { name: link.name })} onClick={onEdit} className="-mr-2.5 ml-auto">
          <Pencil className="size-4" aria-hidden />
        </IconButton>
      </div>
    </li>
  );
}

/** Everything that people open in the browser for the studio. */
export function LinksPage() {
  const { t } = useTranslation();
  const nameOf = useNameOf();
  const { data, error, refresh } = useLive<Links>(LINKS);
  const { q, params, show } = useAsked();
  const find = useCallback((words: string) => show({ q: words }), [show]);
  const where = WHERE.find((w) => w === params.get("where")) ?? null;
  /** The number of the link that is open. */
  const [editing, setEditing] = useState<number | "new" | null>(null);
  const [removing, setRemoving] = useState<Link | null>(null);
  /** The one that was just added. */
  const [added, setAdded] = useState<Link | null>(null);
  const [isRead, setIsRead] = useState(false);
  const said = useSayings((data?.links ?? []).map((link) => link.changed?.by));

  /** Every call answers with all links as they are now. One that failed can have arrived all the same. */
  const save = async (call: () => Promise<Links>) => {
    const answer = await call().catch((e: unknown) => {
      void refresh();
      throw e;
    });
    setLive(LINKS, answer);
    void refreshLive(HANDBOOK); // they stand below the articles too
    return answer;
  };
  const add = async (values: Partial<LinkValues>) => {
    const { links } = await save(() => post(LINKS, values));
    setAdded(links.filter(({ name }) => isSameTitle(name, values.name!)).at(-1) ?? null);
    setIsRead(false);
    show({ q: null, where: null });
  };

  const { found, loose } = findLinks(data?.links ?? [], q);
  const that = (w: (typeof WHERE)[number] | null) => (w ? found.filter((link) => link.onlyHere === (w === "here")) : found);
  const links = that(where);
  const open = data?.links.find((link) => link.id === editing) ?? null;
  const under = added && data?.categories.find((category) => category.id === added.categoryId);
  const isEmpty = data?.links.length === 0;
  const outcome = links.length === 0 ? t("links.none") : !q ? "" : loose ? t("handbook.didYouMean") : t("handbook.found", { what: t("handbook.links", { count: links.length }) });
  const button = <Button onClick={() => setEditing("new")}>{t("links.add")}</Button>;
  return (
    <>
      <Head title={t("links.title")} intro={t("links.intro")} action={data && data.categories.length > 0 && !isEmpty && button} />
      {!data ? (
        error ? (
          <LoadFailed onRetry={refresh} />
        ) : (
          <Loading />
        )
      ) : data.categories.length === 0 ? (
        <FirstCategories />
      ) : (
        <div className="space-y-5">
          {!isEmpty && (
            <div role="search" className="flex flex-wrap items-center gap-3">
              <SearchField
                label={t("links.search")}
                query={q}
                outcome={outcome}
                onQuery={find}
                onEnter={(words) => {
                  const [first] = findLinks(data.links, words).found.filter((link) => !where || link.onlyHere === (where === "here"));
                  if (words && first) window.open(first.url, "_blank", "noopener");
                }}
              />
              <Filters label={t("links.where")}>
                {[null, ...WHERE].map((w) => (
                  <Filter key={w} on={where === w} count={that(w).length} onClick={() => show({ where: w })}>
                    {t(`links.filters.${w ?? "all"}`)}
                  </Filter>
                ))}
              </Filters>
            </div>
          )}
          {added && under && !isRead && (
            <Alert tone="ok" onClose={() => setIsRead(true)}>
              {t("links.added", { name: added.name, category: nameOf(under.name) })}
            </Alert>
          )}
          <Card className="px-8 pb-6.5 max-md:-mx-4 max-md:rounded-none max-md:border-x-0 max-md:px-4 max-md:pb-6">
            {isEmpty ? (
              <Empty text={t("links.empty")} action={t("links.add")} onClick={() => setEditing("new")} />
            ) : links.length === 0 ? (
              <div className="space-y-4 py-9">
                <h2 className="text-lg leading-snug tracking-tight">{t("links.none")}</h2>
                <div className="flex flex-wrap gap-2.5">
                  <Button variant="secondary" onClick={() => show({ q: null, where: null })}>
                    {t("handbook.clear")}
                  </Button>
                  <Button variant="secondary" onClick={() => setEditing("new")}>
                    {t("links.add")}
                  </Button>
                </div>
              </div>
            ) : (
              <>
                {loose && <p className="border-b border-line py-3.5 text-muted">{t("handbook.didYouMean")}</p>}
                <div className="divide-y divide-line">
                  {groupsOf(q ? byBest(data.categories, links) : data.categories, links).map(({ category, items }) => (
                    <section key={category.id} className="py-3 max-md:not-first:pt-4.5 min-[88.5rem]:grid min-[88.5rem]:grid-cols-[168px_minmax(0,1fr)] min-[88.5rem]:gap-x-7">
                      <h2 className="pt-2 pb-1 text-lg leading-snug tracking-tight [overflow-wrap:anywhere] max-md:text-[1.1875rem] min-[88.5rem]:pt-3">{nameOf(category.name)}</h2>
                      <ul>
                        {items.map((link) => (
                          <Row
                            key={link.id}
                            link={link}
                            q={loose ? "" : q}
                            isNew={link.id === added?.id}
                            changed={!!link.changed && daysSince(link.changed.at) < 14 && said.when("changed", link.changed)}
                            onEdit={() => setEditing(link.id)}
                          />
                        ))}
                      </ul>
                    </section>
                  ))}
                </div>
              </>
            )}
          </Card>
        </div>
      )}
      {data && (open || editing === "new") && (
        <LinkDialog
          link={open}
          categories={data.categories}
          onClose={() => setEditing(null)}
          onDelete={() => {
            setEditing(null);
            setRemoving(open);
          }}
          onSave={async (values) => void (await (open ? save(() => put(`${LINKS}/${open.id}`, values)) : add(values)))}
        />
      )}
      {removing && (
        <ConfirmDialog title={t("links.delete", { name: removing.name })} action={t("common.delete")} onClose={() => setRemoving(null)} onConfirm={async () => void (await save(() => del(`${LINKS}/${removing.id}`)))}>
          {t("links.deleteText")}
        </ConfirmDialog>
      )}
    </>
  );
}

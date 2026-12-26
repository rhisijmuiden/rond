import { Button, Card, LoadFailed, Loading, More, Ring, buttonClass, post, refreshLive, useErrorText, useLive } from "@rond/ui";
import { ExternalLink, Pencil } from "lucide-react";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useNavigate, useNavigationType, useSearchParams } from "react-router-dom";
import type { ArticleRow, Found, Handbook, HandbookCategory, Kind, Link as WebLink, Person } from "../../shared/handbook/contract";
import { HANDBOOK } from "../handbook/actions";
import { Completeness } from "../handbook/Completeness";
import { FirstCategories } from "../handbook/FirstCategories";
import { KINDS, byBest, groupsOf, inOrder } from "../handbook/list";
import { NewArticle } from "../handbook/NewArticle";
import { ArticleRows, Filter, Filters, Head, KindIcon, Marked, ROW, SearchField, useSayings } from "../handbook/parts";
import { useNameOf } from "../tickets/parts";

/** Your own drafts, to go on with. */
function Drafts({ drafts }: { drafts: Handbook["drafts"] }) {
  const { t } = useTranslation();
  if (drafts.length === 0) return null;
  return (
    <ul className="space-y-2.5">
      {drafts.map((draft) => (
        <li key={draft.id}>
          <Link to={draft.articleId === null ? `/handbook/new?draft=${draft.id}` : `/handbook/${draft.articleId}/edit`} className="flex min-h-13 items-center gap-3 rounded-lg border border-line bg-surface px-4.5 py-2 shadow-card transition-colors hover:border-brand-light">
            <Pencil className="size-5 shrink-0 text-link" strokeWidth={1.8} aria-hidden />
            <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
              <span className="font-semibold">{draft.title || t("handbook.untitled")}</span> <span className="text-muted">{t("handbook.onlyYou")}</span>
            </span>
            <span className="shrink-0 font-semibold text-link max-[22rem]:sr-only">{t("handbook.goOn")}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

const Group = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="min-w-0">
    <h2 className="pb-1.5 text-lg leading-snug tracking-tight [overflow-wrap:anywhere] max-md:text-[1.1875rem]">{title}</h2>
    {children}
  </section>
);

function LinkRows({ links, q }: { links: WebLink[]; q: string }) {
  const { t } = useTranslation();
  return (
    <ul>
      {links.map((link) => (
        <li key={link.id}>
          <a href={link.url} target="_blank" rel="noopener noreferrer" className={ROW}>
            <ExternalLink role="img" aria-label={t("handbook.link")} strokeWidth={1.8} className="mt-0.5 size-5 shrink-0 text-link" />
            <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
              <Marked text={link.name} q={q} />
              {link.purpose && (
                <span className="block pb-0.5 text-small font-normal text-muted">
                  <Marked text={link.purpose} q={q} />
                </span>
              )}
            </span>
          </a>
        </li>
      ))}
    </ul>
  );
}

/** Nothing has what somebody looked for: that is a reason to write it. */
function Nothing({ q, everything, onWrite }: { q: string; /** Looks in the other kind as well. Not there when it does already. */ everything?: () => void; onWrite: () => void }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const put = async () => {
    setBusy(true);
    setSaid(await post(`${HANDBOOK}/to-write`, { title: q.slice(0, 120) }).then(() => t("handbook.none.listed"), errorText));
    setBusy(false);
    void refreshLive(HANDBOOK);
  };
  return (
    <div className="space-y-4 py-9">
      <div role="status">
        <h2 className="text-lg leading-snug tracking-tight [overflow-wrap:anywhere]">{t("handbook.none.title", { q })}</h2>
        <p className="mt-1.5 text-muted">{t("handbook.none.text")}</p>
      </div>
      <div className="flex flex-wrap gap-2.5">
        <Button onClick={onWrite}>{t("handbook.none.write")}</Button>
        {everything ? (
          <Button variant="secondary" onClick={everything}>
            {t("handbook.none.everything")}
          </Button>
        ) : (
          <Link to="/" className={buttonClass("secondary")}>
            {t("handbook.none.ask")}
          </Link>
        )}
        <Button variant="secondary" loading={busy} onClick={() => void put()}>
          {t("handbook.none.list")}
        </Button>
      </div>
      {said && <p role="status">{said}</p>}
    </div>
  );
}

interface ResultsProps {
  q: string;
  found: Found;
  /** With the choice of the kind that is on. */
  articles: Found["articles"];
  kind: Kind | null;
  categories: HandbookCategory[];
  nameOf: (person: Person) => string;
  onEverything: () => void;
  onWrite: () => void;
}
function Results({ q, found, articles, kind, categories, nameOf, onEverything, onWrite }: ResultsProps) {
  const { t, i18n } = useTranslation();
  const name = useNameOf();
  const links = kind ? [] : found.links;
  if (articles.length + links.length === 0) return <Nothing key={q} q={q} everything={kind ? onEverything : undefined} onWrite={onWrite} />;
  const what = [articles.length > 0 && t("handbook.articles", { count: articles.length }), links.length > 0 && t("handbook.links", { count: links.length })].filter((words) => words !== false);
  const mark = found.loose ? "" : q;
  return (
    <>
      <p role="status" className="py-3.5 text-muted">
        {found.loose ? t("handbook.didYouMean") : t("handbook.found", { what: new Intl.ListFormat(i18n.language).format(what) })} <span className="max-md:hidden">{t("handbook.enterOpens")}</span>
      </p>
      <div className="space-y-4.5 *:border-t *:border-line *:pt-4">
        {groupsOf(byBest(categories, articles), articles).map(({ category, items }) => (
          <Group key={category.id} title={name(category.name)}>
            <ArticleRows articles={items} nameOf={nameOf} q={mark} />
          </Group>
        ))}
        {links.length > 0 && (
          <Group title={t("links.title")}>
            <LinkRows links={links} q={mark} />
          </Group>
        )}
      </div>
    </>
  );
}

/** Everything that is there, by category. */
const Contents = ({ book, articles, nameOf }: { book: Handbook; articles: ArticleRow[]; nameOf: (person: Person) => string }) => {
  const name = useNameOf();
  return (
    <div className="grid gap-x-9 gap-y-7.5 pt-4.5 max-md:gap-y-5.5 max-md:pt-3.5 md:grid-cols-2 xl:grid-cols-3">
      {groupsOf(book.categories, articles).map(({ category, items }) => (
        <Group key={category.id} title={name(category.name)}>
          <ArticleRows articles={items} nameOf={nameOf} />
        </Group>
      ))}
    </div>
  );
};

/** What the team knows. What somebody looks for is in the address, so a link and the button Back work: ?q=intercom&kind=howto. */
export function HandbookPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { key, search } = useLocation();
  const back = useNavigationType() === "POP";
  const [params, setParams] = useSearchParams();
  const { data: book, error, refresh } = useLive<Handbook>(HANDBOOK);
  const q = (params.get("q") ?? "").trim();
  const kind = KINDS.find((k) => k === params.get("kind")) ?? null;
  const asks = q.length > 1;
  const answer = useLive<Found>(asks ? `${HANDBOOK}/search?q=${encodeURIComponent(q)}` : null);
  /** The answer from before stays until the next one is in, or the list would be empty for a moment at every key. */
  const [last, setLast] = useState<{ q: string; found: Found } | null>(null);
  if (answer.data && last?.found !== answer.data) setLast({ q, found: answer.data });
  /** Enter was pressed for this. The answer to it can still be on its way. */
  const [opens, setOpens] = useState<string | null>(null);
  /** The title for a new article, and the number when that is still to write. */
  const [begins, setBegins] = useState<{ title?: string; id?: number } | null>(null);
  const said = useSayings([...(book?.articles ?? []), ...(last?.found.articles ?? [])].map((article) => article.problem?.by).concat((book?.toWrite ?? []).map((title) => title.by)));

  const put = useCallback(
    (values: { q?: string; kind?: Kind | null }) =>
      setParams(
        (now) => {
          const next = new URLSearchParams(now);
          for (const [name, value] of Object.entries(values)) if (value) next.set(name, value);
            else next.delete(name);
          return next;
        },
        { replace: true },
      ),
    [setParams],
  );
  const find = useCallback((words: string) => put({ q: words }), [put]);
  // "Handbook" in the menu, pressed on this page: everything again, from the top.
  useEffect(() => {
    if (!search && !back) window.scrollTo(0, 0);
  }, [key]);

  const found = asks ? (last?.found ?? null) : null;
  const ofKind = <T extends { kind: Kind }>(articles: T[], k: Kind | null) => (k ? articles.filter((article) => article.kind === k) : articles);
  const everything = inOrder(book?.articles ?? []);
  const articles = everything.filter((article) => !article.archived);
  const aside = everything.filter((article) => article.archived);
  const shown = ofKind(found?.articles ?? [], kind);
  useEffect(() => {
    if (opens !== q || !answer.data) return;
    setOpens(null);
    // The first one in the list, and that is the best one.
    const [first] = ofKind(answer.data.articles, kind);
    if (first) navigate(`/handbook/${first.id}`, { state: { from: `/handbook${search}` } });
    else if (!kind && answer.data.links[0]) window.open(answer.data.links[0].url, "_blank", "noopener");
  }, [opens, q, answer.data]);

  const isEmpty = !!book && everything.length === 0;
  const add = book && book.categories.length > 0 && !isEmpty && <Button onClick={() => setBegins({})}>{t("handbook.new")}</Button>;
  return (
    <>
      <Head title={t("handbook.title")} intro={t("handbook.intro")} action={add} />
      {!book ? (
        error ? (
          <LoadFailed onRetry={refresh} />
        ) : (
          <Loading />
        )
      ) : book.categories.length === 0 ? (
        <FirstCategories />
      ) : (
        <div className="space-y-5">
          {!isEmpty && (
            <div role="search" className="flex flex-wrap items-center gap-3">
              <SearchField label={t("handbook.search")} query={q} onQuery={find} onEnter={(words) => setOpens(words.length > 1 ? words : null)} />
              <Filters label={t("handbook.kind")}>
                {[null, ...KINDS].map((k) => (
                  <Filter key={k} on={kind === k} icon={k && <KindIcon kind={k} />} count={ofKind(found?.articles ?? articles, k).length} onClick={() => put({ kind: k })}>
                    {t(`handbook.filters.${k ?? "all"}`)}
                  </Filter>
                ))}
              </Filters>
            </div>
          )}
          <Drafts drafts={book.drafts} />
          <Card className="px-8 pt-2.5 pb-6.5 max-md:-mx-4 max-md:rounded-none max-md:border-x-0 max-md:px-4 max-md:pt-1 max-md:pb-6">
            {isEmpty ? (
              <div className="flex flex-col items-center gap-4 pt-10 pb-6 text-center">
                <Ring value={0.06} size={64} />
                <p className="max-w-prose font-semibold">{t("handbook.empty")}</p>
                <Button onClick={() => setBegins({})}>{t("handbook.new")}</Button>
              </div>
            ) : !asks ? (
              <Contents book={book} articles={ofKind(articles, kind)} nameOf={said.nameOf} />
            ) : found ? (
              <Results q={last!.q} found={found} articles={shown} kind={kind} categories={book.categories} nameOf={said.nameOf} onEverything={() => put({ kind: null })} onWrite={() => setBegins({ title: q[0]!.toUpperCase() + q.slice(1, 120) })} />
            ) : answer.error ? (
              <LoadFailed onRetry={answer.refresh} />
            ) : (
              <Loading />
            )}
          </Card>
          {!asks && !isEmpty && articles.length > 0 && <Completeness book={book} articles={articles} said={said} onWrite={(title) => setBegins(title)} />}
          {!asks && aside.length > 0 && (
            <More title={t("handbook.aside.title", { count: aside.length })} className="bg-surface">
              <ArticleRows articles={aside} nameOf={said.nameOf} />
            </More>
          )}
        </div>
      )}
      {book && begins && <NewArticle book={book} title={begins.title} missing={begins.id} onClose={() => setBegins(null)} />}
    </>
  );
}

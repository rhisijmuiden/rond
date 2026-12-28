import { ApiError, Avatar, Button, Card, ConfirmDialog, LoadFailed, Loading, PageHeader, Ring, buttonClass, cx, del, hasRole, patch, refreshLive, useLive, useSession } from "@rond/ui";
import { List, Pencil } from "lucide-react";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useNavigate, useNavigationType, useParams } from "react-router-dom";
import type { Article, Handbook, Missing as Unwritten } from "../../shared/handbook/contract";
import { headingsOf, stepsOf } from "../../shared/handbook/text";
import { HANDBOOK, articleUrl } from "../handbook/actions";
import { OnThisPage, Tree } from "../handbook/Beside";
import { daysSince } from "../handbook/dates";
import { GoesWith } from "../handbook/GoesWith";
import { NewArticle } from "../handbook/NewArticle";
import { OwnDraft, Problem, Published, PutAside } from "../handbook/OnTop";
import { Back, CheckRing, useSayings, type Sayings } from "../handbook/parts";
import { Progress } from "../handbook/Progress";
import { useSteps } from "../handbook/steps";
import { Failed, StillRight, useAnswer, useChange } from "../handbook/StillRight";
import { ArticleText } from "../handbook/text/ArticleText";
import { useNameOf } from "../tickets/parts";

/** What comes along with somebody who goes to this page. */
interface Coming {
  /** The start page, with what they were looking for. */
  from?: string;
  /** They just published this. */
  published?: { before: number | null };
}

/** To where somebody was searching. */
function ToHandbook() {
  const { t } = useTranslation();
  return <Back className="shrink-0" to={(useLocation().state as Coming | null)?.from ?? "/handbook"}>{t("handbook.title")}</Back>;
}

const wide = matchMedia("(min-width: 48rem)");
const watchWidth = (tell: () => void) => {
  wide.addEventListener("change", tell);
  return () => wide.removeEventListener("change", tell);
};

/** How far somebody can trust it: who changed it last, and who said last that it is right. */
function Trust({ article, said }: { article: Article; said: Sayings }) {
  const { t } = useTranslation();
  const { kind, steps, version, checked, lookedAt } = article;
  const isChanged = !!checked && version.at > checked.at;
  const isOne = checked?.by?.id === version.by?.id && !!checked && daysSince(checked.at) === daysSince(version.at);
  return (
    <span className="flex flex-wrap items-center gap-x-4.5 gap-y-1.5 text-small max-md:flex-col max-md:items-start">
      {steps > 0 && (
        <span className="flex items-center gap-2 font-semibold text-fg">
          <List className="size-5 shrink-0 text-link" strokeWidth={1.8} aria-hidden />
          <span>{t("handbook.steps.count", { count: steps })}</span>
        </span>
      )}
      {!isOne && (
        <span className="flex items-center gap-2">
          <Avatar id={version.by?.id ?? null} name={version.by?.name ?? ""} className="size-6 text-[0.625rem] print:hidden" />
          {/* As long as nobody said anything about it, that is when it was first published. */}
          <span>{said.when(version.at === lookedAt ? "written" : "changed", version)}</span>
        </span>
      )}
      <span className="flex items-center gap-2">
        <CheckRing since={isChanged ? null : (checked?.at ?? null)} />
        <span>{(checked ? said.when(kind === "howto" ? "worked" : "checked", checked) : t(`handbook.check.${kind}.never`)) + (isChanged ? `. ${t(`handbook.check.${kind}.changed`)}` : "")}</span>
      </span>
    </span>
  );
}

const LINK = "inline-flex min-h-11 items-center text-sm font-semibold text-link underline underline-offset-3 hover:decoration-2";
/** What few people do with an article. */
function Rest({ article }: { article: Article }) {
  const { t } = useTranslation();
  const { user } = useSession();
  const { state } = useLocation();
  const navigate = useNavigate();
  const { busy, error, change } = useChange(article);
  const [asks, setAsks] = useState(false);
  return (
    <div className="mt-4.5 flex flex-wrap gap-x-5 print:hidden">
      <button type="button" onClick={() => window.print()} className={LINK}>
        {t("handbook.print")}
      </button>
      <Link to={`/handbook/${article.id}/versions`} state={state} className={LINK}>
        {t("handbook.versions.title")}
      </Link>
      {!article.archived && (
        <button type="button" aria-disabled={busy} onClick={() => void change(() => patch<Article>(articleUrl(article.id), { archived: true }), () => window.scrollTo({ top: 0, behavior: "smooth" }))} className={LINK}>
          {t("handbook.aside.put")}
        </button>
      )}
      {hasRole(user, "admin") && (
        <button type="button" onClick={() => setAsks(true)} className={cx(LINK, "text-bad!")}>
          {t("common.delete")}
        </button>
      )}
      <Failed error={error} />
      {asks && (
        <ConfirmDialog
          title={t("handbook.delete.title", { title: article.title })}
          action={t("common.delete")}
          onClose={() => setAsks(false)}
          onConfirm={async () => {
            await del(articleUrl(article.id));
            // Whoever walked on meanwhile stays there.
            if (window.location.pathname === `/handbook/${article.id}`) navigate("/handbook", { replace: true });
            void refreshLive("/api/");
          }}
        >
          {t("handbook.delete.text")}
        </ConfirmDialog>
      )}
    </div>
  );
}

/** Only on paper: how old it is, and where the newest one stands. */
function PaperLine({ id }: { id: number }) {
  const { t, i18n } = useTranslation();
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const print = () => flushSync(() => setNow(new Date()));
    window.addEventListener("beforeprint", print);
    return () => window.removeEventListener("beforeprint", print);
  }, []);
  return <p className="mt-8 hidden border-t border-line pt-2 text-small print:block">{t("handbook.paper", { day: now.toLocaleDateString(i18n.language === "nl" ? "nl-NL" : "en-GB", { dateStyle: "long" }), address: `${location.host}/handbook/${id}` })}</p>;
}

function Reading({ article }: { article: Article }) {
  const { t } = useTranslation();
  const nameOf = useNameOf();
  const navigate = useNavigate();
  const { state, hash, key, pathname } = useLocation();
  const isBack = useNavigationType() === "POP" && key !== "default";
  // On a phone there is no room for what else is in the handbook, so it does not get it either.
  const { data: book } = useLive<Handbook>(useSyncExternalStore(watchWidth, () => wide.matches) ? HANDBOOK : null);
  const category = book?.categories.find(({ id }) => id === article.categoryId);
  const { published: just, ...along } = (state as Coming | null) ?? {};
  const [published, setPublished] = useState(just);
  const names = useMemo(() => (article.kind === "howto" ? stepsOf(article.doc) : []), [article.kind, article.doc]);
  const headings = useMemo(() => headingsOf(article.doc), [article.doc]);
  const steps = useSteps(article.id, names);
  const answer = useAnswer(article, {
    onYes: steps.forget,
    onUndo: () => steps.put(steps.done),
    onProblem: () => {
      steps.put([]);
      document.getElementById("main")!.focus({ preventScroll: true });
      window.scrollTo({ top: 0, behavior: "smooth" }); // there it stands now
    },
  });
  const said = useSayings([article.version.by, article.checked?.by, ...article.problems.map(({ by }) => by)]);
  const hasSteps = names.length > 0;

  // It is news only once, and not again when somebody comes back here.
  useEffect(() => {
    if (just) navigate(pathname + hash, { replace: true, state: along });
  }, []);
  // The page was not there yet when the browser looked for the place in the address. The keyboard goes along, as with any link.
  useEffect(() => {
    const place = hash && !isBack && document.getElementById(decodeURIComponent(hash.slice(1)));
    if (!place) return;
    place.scrollIntoView();
    place.tabIndex = -1;
    place.style.outlineOffset = "4px";
    place.focus({ preventScroll: true });
  }, [hash, key]);

  return (
    <div className={cx("grid min-w-0 items-start gap-7 max-[75rem]:flex max-[75rem]:flex-col max-[75rem]:items-stretch print:block", hasSteps ? "grid-cols-[minmax(0,1fr)_172px]" : "grid-cols-[212px_minmax(0,1fr)]", "min-[88.5rem]:grid-cols-[212px_minmax(0,1fr)_172px]")}>
      <Tree book={book} article={article} className={hasSteps ? "max-[88.5rem]:hidden" : "max-[75rem]:hidden"} />
      <Card className="min-w-0 px-12 pt-3.5 pb-9 max-[75rem]:px-8 max-[75rem]:pb-8 max-md:-mx-4 max-md:-mt-[22px] max-md:rounded-none max-md:border-0 max-md:px-4 max-md:pt-1.5 max-md:shadow-none print:m-0 print:border-0 print:p-0 print:shadow-none">
        <article>
          <div className="mb-3 flex min-h-11 items-center gap-2.5 max-md:mb-2 print:hidden">
            <ToHandbook />
            {category && <span className="min-w-0 truncate text-small text-muted max-md:hidden">{nameOf(category.name)}</span>}
            <Link to={`/handbook/${article.id}/edit`} state={along} className={cx(buttonClass("secondary"), "ml-auto px-4!")}>
              <Pencil className="size-4" aria-hidden />
              {t("handbook.edit")}
            </Link>
          </div>
          <PageHeader title={article.title} description={<Trust article={article} said={said} />} />
          <div className="-mt-3.5 mb-6 space-y-2.5 empty:hidden">
            {published && <Published article={article} before={published.before} onClose={() => setPublished(undefined)} />}
            {article.archived && <PutAside article={article} />}
            {article.draftId !== null && <OwnDraft article={article} />}
            {article.problems.map((problem) => (
              <Problem key={problem.id} article={article} problem={problem} said={said} asks={!!published} />
            ))}
          </div>
          <ArticleText doc={article.doc} steps={hasSteps ? { done: steps.done, onToggle: (step) => steps.put(steps.done.has(step) ? [...steps.done].filter((other) => other !== step) : [...steps.done, step]) } : undefined} />
          <GoesWith article={article} />
          <StillRight article={article} answer={answer} said={said} />
          <PaperLine id={article.id} />
        </article>
        <Rest article={article} />
      </Card>
      {hasSteps ? !answer.asks && <Progress steps={names} done={steps.done} onDone={steps.put} answer={answer} /> : headings.length > 1 && <OnThisPage headings={headings} className="max-[88.5rem]:hidden" />}
    </div>
  );
}

/** Somebody missed this, and nobody wrote it yet. */
function ToWrite({ missing }: { missing: Unwritten }) {
  const { t } = useTranslation();
  const { state } = useLocation();
  const { data: book } = useLive<Handbook>(HANDBOOK);
  const said = useSayings([missing.by, ...missing.writing]);
  const [begins, setBegins] = useState(false);
  return (
    <>
      <ToHandbook />
      <div className="flex flex-col items-center py-14 text-center">
        <Ring value={0.06} size={64} className="mb-5" />
        <PageHeader title={missing.title} description={t(missing.by ? "handbook.unwritten.by" : "handbook.unwritten.bySomebody", { name: missing.by && said.nameOf(missing.by), ago: said.ago(missing.at) })} />
        {missing.draftId !== null ? (
          <Link to={`/handbook/${missing.id}/edit`} state={state} className={buttonClass()}>
            {t("handbook.goOn")}
          </Link>
        ) : (
          <Button disabled={!book} onClick={() => setBegins(true)}>
            {t("handbook.none.write")}
          </Button>
        )}
        {missing.writing.length > 0 && <p className="mt-4 text-muted">{t("handbook.unwritten.busy", { name: said.nameOf(missing.writing[0]!) })}</p>}
      </div>
      {begins && <NewArticle book={book!} title={missing.title} missing={missing.id} onClose={() => setBegins(false)} />}
    </>
  );
}

/** A number that does not exist, or an article that was deleted. */
export function NoArticle() {
  const { t } = useTranslation();
  return (
    <div className="flex min-h-[50dvh] flex-col items-center justify-center text-center">
      <Ring value={0.5} size={96} className="mb-6 rotate-45" />
      <PageHeader title={t("handbook.missing.title")} description={t("handbook.missing.text")} />
      <Link to="/handbook" className={buttonClass()}>
        {t("handbook.missing.back")}
      </Link>
    </div>
  );
}

function View({ id }: { id: string }) {
  const url = /^\d{1,15}$/.test(id) ? articleUrl(id) : null;
  const { data: article, error, refresh } = useLive<Article | Unwritten>(url);
  if (!url || (error instanceof ApiError && error.status === 404)) return <NoArticle />;
  if (!article) return error ? <LoadFailed onRetry={refresh} /> : <Loading />;
  return "version" in article ? <Reading article={article} /> : <ToWrite missing={article} />;
}

export function ArticlePage() {
  const { id = "" } = useParams();
  return <View key={id} id={id} />;
}

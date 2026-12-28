import { Alert, ApiError, At, Button, Card, ConfirmDialog, Dialog, Field, Input, LoadFailed, Loading, PageHeader, Pill, cx, get, intoSight, keepUnsent, post, refreshLive, unsaved, useErrorText, useKeepPlace, useLive, useSession } from "@rond/ui";
import { Check, CloudOff, Loader2 } from "lucide-react";
import { Suspense, lazy, useEffect, useRef, useState, useSyncExternalStore, type ComponentRef } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import type { Article, Found, Handbook, Missing } from "../../shared/handbook/contract";
import { HANDBOOK, articleUrl } from "../handbook/actions";
import { Difference } from "../handbook/Difference";
import { openWriting, startOf, type Text, type Writing } from "../handbook/draft";
import { firstDifference } from "../handbook/differs";
import { KINDS } from "../handbook/list";
import { CategoryField, useSayings } from "../handbook/parts";
import { template } from "../handbook/text/templates";
import { sendPicture } from "../screenshots/sendPicture";
import { NoArticle } from "./Article";

const Editor = lazy(() => import("../handbook/text/Editor"));

interface Coming {
  from?: string;
  /** What to begin with, from the dialog "New article". */
  start?: Text;
}

/** One line that grows along with a long title. */
function Title({ value, locked, error, field, onChange, onEnter }: { value: string; locked: boolean; error: string | false; field: React.Ref<HTMLTextAreaElement>; onChange: (title: string) => void; onEnter: () => void }) {
  const { t } = useTranslation();
  return (
    <>
      <div data-text={value || t("handbook.write.title")} className="grid font-display text-[1.6875rem] leading-[1.15] font-bold tracking-[-0.02em] [overflow-wrap:anywhere] after:invisible after:col-start-1 after:row-start-1 after:whitespace-pre-wrap after:content-[attr(data-text)_'_'] md:text-[2.125rem]">
        <textarea
          ref={field}
          rows={1}
          maxLength={120}
          aria-label={t("handbook.write.title")}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "title-hint" : undefined}
          placeholder={t("handbook.write.title")}
          readOnly={locked}
          value={value}
          onChange={(e) => onChange(e.target.value.replace(/\s*\n\s*/g, " "))}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
            e.preventDefault();
            onEnter();
          }}
          className="col-start-1 row-start-1 resize-none overflow-hidden bg-transparent outline-none placeholder:text-muted"
        />
      </div>
      {error && (
        <p id="title-hint" className="mt-1 text-small font-semibold text-bad">
          {error}
        </p>
      )}
    </>
  );
}

/** Writing: the text of the article, and around it everything that belongs to it. */
function Desk({ writing, article }: { writing: Writing; /** null: it is not there yet. undefined: it is gone. */ article: Article | Missing | null | undefined }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const navigate = useNavigate();
  const location = useLocation();
  const { from, start } = (location.state as Coming | null) ?? {};
  const [me] = useState(useSession().user!.id);
  const { copy, status, round, error, other, gone, publishing, published } = useSyncExternalStore(writing.watch, writing.get);
  const { text } = copy;
  const { data: book } = useLive<Handbook>(HANDBOOK);
  useKeepPlace(); // what comes to stand above the text does not push it away
  const newest = article && "version" in article ? article : null;
  const said = useSayings([newest?.version.by, ...(newest?.problems.map(({ by }) => by) ?? []), ...(article?.writing ?? [])]);
  const editor = useRef<ComponentRef<typeof Editor>>(null);
  const title = useRef<HTMLTextAreaElement>(null);
  const category = useRef<HTMLDivElement>(null);
  const refusal = useRef<HTMLDivElement>(null);
  /** Pictures that are still on their way, and what waits for them. */
  const [waiting, setWaiting] = useState(0);
  const [then, setThen] = useState<"publish" | "leave" | null>(null);
  const [asks, setAsks] = useState(false);
  const isBehind = !!newest && newest.version.id !== text.baseVersionId && !publishing && !published && !then;
  const code = error instanceof ApiError ? error.code : null;
  const leave = () => navigate(copy.articleId === null || !newest ? (from ?? "/handbook") : `/handbook/${copy.articleId}`, { state: { from } });

  useEffect(() => writing.show(), [writing]);
  // Loading this page again has to find the draft. Only what stands behind the ? changes, or the page would begin again.
  useEffect(() => {
    if (location.pathname === "/handbook/new" && copy.id !== null) navigate(`/handbook/new?draft=${copy.id}`, { replace: true, state: location.state });
  }, [copy.id]);
  useEffect(() => {
    if (article === undefined && copy.articleId !== null) writing.loseArticle();
  }, [article, copy.articleId]);
  // A new article that came out on another screen has a page of its own, and there it says what is different.
  useEffect(() => {
    const own = `/handbook/${copy.articleId}/edit`;
    if (copy.articleId !== null && status === "saved" && location.pathname !== own) navigate(own, { replace: true, state: location.state });
  }, [copy.articleId, status]);
  useEffect(() => {
    if (isBehind && writing.isUntouched()) writing.goOnFrom(newest, true);
  }, [isBehind]);
  useEffect(() => {
    if (!published) return;
    const isChange = published.id === copy.articleId && published.version.id !== text.baseVersionId;
    navigate(`/handbook/${published.id}`, { replace: true, state: { from, published: { before: isChange ? text.baseVersionId : null } } });
  }, [published]);
  // A picture that is not in yet is not in the draft either: until then the browser asks before somebody closes the page.
  useEffect(() => {
    if (!waiting) return;
    unsaved.set("handbook.pictures", { save: () => undefined });
    return () => void unsaved.delete("handbook.pictures");
  }, [waiting]);
  useEffect(() => {
    if (waiting || !then) return;
    setThen(null);
    if (then === "leave") leave();
    else void writing.publish();
  }, [waiting, then]);
  // What is missing gets the cursor.
  useEffect(() => {
    if (code === "article_title_required") title.current?.focus();
    else if (code === "category_unknown") category.current?.querySelector("select")?.focus();
    else if (code === "article_changed") document.getElementById("difference")?.focus();
    else if (code === "validation_failed") {
      const path = (error as ApiError & { body: { issues?: { path: (string | number)[] }[] } }).body?.issues?.[0]?.path;
      if (path) editor.current?.show(path);
    } else if (!document.activeElement?.matches(".ProseMirror, input, textarea")) intoSight(refusal.current); // or the page jumps away from the line that somebody is typing
  }, [error]);

  const needsCategory = copy.articleId === null || !newest;
  const locked = publishing;
  const discard = (
    <button type="button" onClick={() => (writing.isUntouched() && copy.id === null ? leave() : setAsks(true))} disabled={locked} className={LINK}>
      {t("handbook.write.discard")}
    </button>
  );
  const isWaiting = status === "waiting";
  const differs = other ? firstDifference(text, other) : [];
  const Icon = isWaiting ? CloudOff : status === "saving" || publishing || then ? Loader2 : Check;
  const words = then ? t("handbook.write.pictures", { count: waiting }) : publishing ? t(isWaiting ? "handbook.write.notYetOut" : "handbook.write.publishing") : t(`handbook.write.status.${status}`);
  const inPlace = code === "article_title_required" || code === "category_unknown" || code === "draft_changed" || (code === "article_changed" && isBehind);
  return (
    <>
      <div className="sr-only">
        <PageHeader title={text.title.trim() || t("handbook.untitled")} />
      </div>
      <div className="flex flex-col gap-7 md:max-[75rem]:gap-5 min-[75rem]:grid min-[75rem]:grid-cols-[212px_minmax(0,1fr)] min-[75rem]:items-start min-[88.5rem]:grid-cols-[212px_minmax(0,1fr)_172px]">
        <div ref={category} className="flex flex-col gap-3.5 max-md:order-last md:max-[75rem]:grid md:max-[75rem]:grid-cols-3 min-[75rem]:sticky min-[75rem]:top-[calc(var(--standstill,0px)+1.5rem)] min-[75rem]:pt-3">
          <CategoryField categories={book?.categories} value={text.categoryId ?? newest?.categoryId ?? null} canBeNone={needsCategory} isMissing={code === "category_unknown"} disabled={locked} onPick={(categoryId) => writing.change({ categoryId })} />
          <fieldset disabled={locked}>
            <legend className="mb-1.5 font-semibold">{t("handbook.kind")}</legend>
            <div className="flex flex-wrap gap-2">
              {KINDS.map((kind) => (
                <Pill key={kind} on={text.kind === kind} onClick={() => writing.change({ kind })}>
                  {t(`handbook.kinds.${kind}`)}
                </Pill>
              ))}
            </div>
          </fieldset>
          <Field label={t("handbook.alsoCalled")} hint={t("handbook.write.alsoCalledHint")}>
            {(f) => <Input {...f} maxLength={200} autoComplete="off" readOnly={locked} value={text.alsoCalled} onChange={(e) => writing.change({ alsoCalled: e.target.value })} />}
          </Field>
        </div>
        <div className="min-w-0 space-y-4">
          {gone && <Alert tone="warn">{t("handbook.write.gone")}</Alert>}
          {!!article?.writing.length && <Alert>{t("handbook.write.too", { count: article.writing.length, names: article.writing.map(said.nameOf).join(", ") })}</Alert>}
          {newest?.problems.map(({ id, by, at, text }) => (
            <Alert key={id} tone="warn">
              <strong>{t(`handbook.problem.${newest.kind}`, { name: by ? said.nameOf(by) : t("handbook.somebody"), ago: said.ago(at) })}</strong> <span>{text}</span>
            </Alert>
          ))}
          {isBehind && !writing.isUntouched() && (
            <Difference
              key={newest.version.id}
              article={newest}
              base={text.baseVersionId}
              mine={text}
              name={newest.version.by && said.nameOf(newest.version.by)}
              onTaken={() => {
                writing.goOnFrom(newest);
                editor.current?.focus();
              }}
              onPublish={() => {
                writing.goOnFrom(newest);
                setThen("publish");
              }}
              discard={discard}
            />
          )}
          {!!error && !inPlace && (
            <Alert ref={refusal} tone="bad">
              {errorText(error)}
            </Alert>
          )}
          <Card className="max-md:-mx-4 max-md:rounded-none max-md:border-x-0 max-md:shadow-none max-md:first:-mt-[22px] max-md:first:border-t-0">
            <Suspense fallback={<Loading />}>
              <Editor
                key={round}
                ref={editor}
                start={text.doc}
                begins={!!start}
                kind={text.kind}
                locked={locked}
                awaited={!!then}
                onChange={(doc, waiting) => {
                  setWaiting(waiting.length);
                  writing.change({ doc });
                  // The text is kept in the browser, a picture is not: when the page goes now, somebody hears that when they are back.
                  const { id, articleId } = writing.get().copy;
                  const page = articleId ? `/handbook/${articleId}/edit` : `/handbook/new${id ? `?draft=${id}` : ""}`;
                  keepUnsent(me, "handbook.pictures", waiting.length ? { title: waiting.join(", "), page, failed: { text: "articleText.notIn", link: "articleText.back" } } : undefined);
                }}
                onPicture={(file) => sendPicture(file, () => undefined, new AbortController().signal)}
                onFind={async (q) => (q.trim() ? (await get<Found>(`${HANDBOOK}/search?q=${encodeURIComponent(q.trim())}`)).articles.filter(({ id }) => id !== copy.articleId) : [])}
                onMissing={async (title) => {
                  const { id } = await post<{ id: number }>(`${HANDBOOK}/to-write`, { title });
                  void refreshLive(HANDBOOK);
                  return id;
                }}
                end={(warns) => (
                  <Button variant={warns ? "secondary" : "primary"} loading={publishing || then === "publish"} onClick={() => setThen("publish")}>
                    {t("handbook.write.publish")}
                  </Button>
                )}
                head={
                  <div className="pt-4 pb-6">
                    <Title field={title} value={text.title} locked={locked} error={code === "article_title_required" && t("handbook.write.needTitle")} onChange={(title) => writing.change({ title })} onEnter={() => editor.current?.focus()} />
                    <div className="mt-2 flex flex-wrap items-center gap-x-4.5 text-small text-muted">
                      <p ref={publishing && isWaiting ? intoSight : undefined} role="status" className={cx("flex min-w-0 scroll-mt-20 items-center gap-2 py-1", isWaiting && "font-semibold text-warn")}>
                        <Icon className={cx("size-4 shrink-0", Icon === Loader2 && "animate-spin", Icon === Check && "text-ok")} aria-hidden />
                        <span>{words}</span>
                      </p>
                      <span>{t("handbook.write.onlyYou")}</span>
                      <span className="flex gap-x-4.5">
                        <button type="button" onClick={() => setThen("leave")} disabled={locked} className={LINK}>
                          {t("handbook.write.later")}
                        </button>
                        {discard}
                      </span>
                    </div>
                  </div>
                }
              />
            </Suspense>
          </Card>
        </div>
      </div>
      {other && (
        <Dialog
          busy
          title={t("handbook.other.title")}
          onClose={() => undefined}
          footer={
            <>
              <Button variant="secondary" onClick={writing.takeOther}>
                {t("handbook.other.take")}
              </Button>
              <Button onClick={() => void writing.keepThis()}>{t("handbook.other.keep")}</Button>
            </>
          }
        >
          <div className="space-y-3">
            <p>{t("handbook.other.text")}</p>
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1">
              <dt className="text-muted">{t("handbook.other.this")}</dt>
              <dd className="font-semibold">
                <At iso={copy.changedAt} />
                <span className="block font-normal text-muted [overflow-wrap:anywhere]">{differs[0]}</span>
              </dd>
              <dt className="text-muted">{t("handbook.other.that")}</dt>
              <dd className="font-semibold">
                <At iso={other.savedAt} />
                <span className="block font-normal text-muted [overflow-wrap:anywhere]">{differs[1]}</span>
              </dd>
            </dl>
          </div>
        </Dialog>
      )}
      {asks && (
        <ConfirmDialog
          title={t("handbook.write.discardTitle")}
          action={t("handbook.write.discard")}
          onClose={() => setAsks(false)}
          onConfirm={async () => {
            await writing.discard();
            leave();
          }}
        >
          {t(newest ? "handbook.write.discardText" : "handbook.write.discardNew")}
        </ConfirmDialog>
      )}
    </>
  );
}
const LINK = "min-h-11 font-semibold text-link underline underline-offset-3 hover:decoration-2 disabled:opacity-50";

/** Finds what there is to go on with, before anything can be typed. */
function Opening({ id }: { id: string | undefined }) {
  const { t } = useTranslation();
  const { user } = useSession();
  const location = useLocation();
  const url = id === undefined ? null : articleUrl(id);
  const { data: article, error, refresh } = useLive<Article | Missing>(url);
  const isGone = error instanceof ApiError && error.status === 404;
  const isReady = !url || !!article || isGone;
  const [writing, setWriting] = useState<Writing | null>(null);
  const [failed, setFailed] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (writing || !isReady) return;
    let here = true;
    const draft = Number(new URLSearchParams(location.search).get("draft")) || null;
    const empty = (title: string): Text => ({ baseVersionId: null, categoryId: null, kind: "explanation", title, alsoCalled: "", doc: template("empty", t) });
    const start = article && "version" in article ? startOf(article) : isGone || draft ? null : ((location.state as Coming | null)?.start ?? empty(article?.title ?? ""));
    setFailed(null);
    openWriting(user!.id, id === undefined ? null : Number(id), article?.draftId ?? draft, start).then(
      (opened) => here && setWriting(opened),
      (e: unknown) => here && setFailed(e),
    );
    return () => void (here = false);
  }, [isReady, attempt]);
  if (writing) return <Desk writing={writing} article={url ? (isGone ? undefined : article) : null} />;
  if (failed instanceof ApiError && failed.status === 404) return <NoArticle />;
  if (failed) return <LoadFailed onRetry={() => setAttempt(attempt + 1)} />;
  return error && !isGone ? <LoadFailed onRetry={refresh} /> : <Loading />;
}

export function WritePage() {
  const { id } = useParams();
  return id !== undefined && !/^\d{1,15}$/.test(id) ? <NoArticle /> : <Opening key={id} id={id} />;
}

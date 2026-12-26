import { Alert, ApiError, At, Avatar, Button, Card, Chip, ConfirmDialog, LoadFailed, Loading, PageHeader, cx, del, hasRole, post, refreshLive, useErrorText, useLive, useSession } from "@rond/ui";
import { ChevronDown, ChevronLeft } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import type { Article, Version, Written } from "../../shared/handbook/contract";
import { HANDBOOK, articleUrl, showArticle } from "../handbook/actions";
import { useSayings } from "../handbook/parts";
import { ArticleText } from "../handbook/text/ArticleText";
import { Changes } from "../handbook/text/Changes";
import { NoArticle } from "./Article";

const VERSIONS = `${HANDBOOK}/versions`;

/** What somebody changed: the difference with the version from before. */
function Opened({ id, before }: { id: number; /** null: there is none, or it was destroyed. */ before: number | null }) {
  const { t } = useTranslation();
  const now = useLive<Version & Written>(`${VERSIONS}/${id}`);
  const then = useLive<Version & Written>(before === null ? null : `${VERSIONS}/${before}`);
  const failed = [now, then].find(({ data, error }) => !data && error);
  if (failed) return <LoadFailed onRetry={failed.refresh} />;
  if (!now.data || (before !== null && !then.data)) return <Loading />;
  return then.data ? (
    <Changes before={then.data} after={now.data} />
  ) : (
    <>
      <p className="mb-3 text-muted">{t("handbook.versions.oldest")}</p>
      <ArticleText doc={now.data.doc} />
    </>
  );
}

function Row({ version, name, earlier, isNewest, onPutBack, onDestroy }: { version: Version; name: string; /** The versions from before this one, the newest first. */ earlier: Version[]; isNewest: boolean; onPutBack: () => Promise<void>; onDestroy: () => void }) {
  const { t } = useTranslation();
  const { user } = useSession();
  const errorText = useErrorText();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const putBack = async () => {
    setBusy(true);
    setError(null);
    await onPutBack().catch(setError);
    setBusy(false);
  };
  return (
    <li className="border-b border-line last:border-b-0">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-h-15 w-full items-center gap-3 px-5 py-2.5 text-left transition-colors hover:bg-surface-2 max-md:px-4">
        <Avatar id={version.by?.id ?? null} name={version.by?.name ?? ""} className="size-8 text-xs" />
        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-0.5">
          <span className="font-semibold [overflow-wrap:anywhere]">{name}</span>
          <At iso={version.at} className="text-small text-muted" />
          {isNewest && <Chip tone="ok">{t("handbook.versions.newest")}</Chip>}
        </span>
        <ChevronDown className={cx("size-4 shrink-0 text-muted transition-transform", open && "rotate-180")} aria-hidden />
      </button>
      {open && (
        <div className="space-y-5 px-5 pt-2 pb-6 max-md:px-4">
          <Opened id={version.id} before={earlier[0]?.id ?? null} />
          {!!error && <Alert tone="bad">{errorText(error)}</Alert>}
          <div className="flex flex-wrap gap-2.5 empty:hidden">
            {!isNewest && (
              <Button variant="secondary" loading={busy} onClick={() => void putBack()}>
                {t("handbook.versions.putBack")}
              </Button>
            )}
            {earlier.length > 0 && hasRole(user, "admin") && (
              <Button variant="ghost" className="text-bad! first:-ml-4.5" onClick={onDestroy}>
                {t("handbook.versions.destroy")}
              </Button>
            )}
          </div>
        </div>
      )}
    </li>
  );
}

/** Who changed the article, when and what. Nothing that was in it is lost, until an administrator destroys it. */
function History({ id }: { id: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { state } = useLocation();
  const url = `${articleUrl(id)}/versions`;
  const { data: versions, error, refresh } = useLive<Version[]>(url);
  const { data: article } = useLive<Article>(articleUrl(id));
  const said = useSayings((versions ?? []).map(({ by }) => by));
  const [destroys, setDestroys] = useState<Version | null>(null);
  if (error instanceof ApiError && error.status === 404) return <NoArticle />;
  if (!versions) return error ? <LoadFailed onRetry={refresh} /> : <Loading />;
  const newest = versions[0]!;
  const before = (version: Version) => versions.filter((other) => other.id < version.id);
  const putBack = async (version: Version) => {
    const now = await post<Article>(`${VERSIONS}/${version.id}/putback`, { baseVersionId: newest.id }).catch((e: unknown) => {
      void refresh();
      throw e;
    });
    void showArticle(now);
    // Whoever walked on meanwhile stays there.
    if (window.location.pathname === `/handbook/${id}/versions`) navigate(`/handbook/${id}`, { state: { ...(state as object | null), published: { before: now.version.id === newest.id ? null : newest.id } } });
  };
  return (
    <div className="max-w-[52rem]">
      <Link to={`/handbook/${id}`} state={state} className="mb-2 -ml-2 inline-flex min-h-11 items-center gap-1 rounded-md pr-2 pl-1 font-semibold text-link hover:bg-surface-2">
        <ChevronLeft className="size-5 shrink-0" aria-hidden />
        <span className="min-w-0 [overflow-wrap:anywhere]">{article?.title ?? t("handbook.title")}</span>
      </Link>
      <PageHeader title={t("handbook.versions.title")} description={t("handbook.versions.intro")} />
      <Card className="overflow-hidden max-md:-mx-4 max-md:rounded-none max-md:border-x-0">
        <ul>
          {versions.map((version) => (
            <Row
              key={version.id}
              version={version}
              name={version.by ? said.nameOf(version.by) : t("handbook.somebody")}
              earlier={before(version)}
              isNewest={version === newest}
              onPutBack={() => putBack(version)}
              onDestroy={() => setDestroys(version)}
            />
          ))}
        </ul>
      </Card>
      {destroys && (
        <ConfirmDialog
          title={t("handbook.versions.destroyTitle", { count: before(destroys).length })}
          action={t("handbook.versions.destroyThem")}
          onClose={() => setDestroys(null)}
          onConfirm={async () => {
            await del(`${VERSIONS}/${destroys.id}/earlier`);
            await refreshLive(url);
          }}
        >
          {t("handbook.versions.destroyText")}
        </ConfirmDialog>
      )}
    </div>
  );
}

export function VersionsPage() {
  const { id = "" } = useParams();
  return /^\d{1,15}$/.test(id) ? <History key={id} id={id} /> : <NoArticle />;
}

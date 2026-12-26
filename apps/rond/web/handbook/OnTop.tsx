import { Alert, Button, ConfirmDialog, IconButton, buttonClass, cx, del, hasRole, intoSight, patch, post, useErrorText, useSession } from "@rond/ui";
import { Trash2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation } from "react-router-dom";
import type { Article } from "../../shared/handbook/contract";
import { HANDBOOK, articleUrl, showArticle } from "./actions";
import { openWriting, startOf } from "./draft";
import type { Sayings } from "./parts";
import { useChange } from "./StillRight";

/** What has to be known before somebody reads on, with what can be done about it. */
const Box = ({ warns, children, actions }: { warns?: boolean; children: ReactNode; actions: ReactNode }) => (
  <div className={cx("mt-2.5 flex flex-wrap items-center gap-x-5 gap-y-3 rounded-[10px] px-4 py-3 print:hidden", warns ? "bg-warn-soft" : "bg-surface-2")}>
    <p className="min-w-0 flex-[1_1_200px] [overflow-wrap:anywhere]">{children}</p>
    <div className="flex flex-wrap gap-2.5">{actions}</div>
  </div>
);
export const Failed = ({ error }: { error: unknown }) => {
  const errorText = useErrorText();
  return (
    !!error && (
      <Alert ref={intoSight} tone="bad" className="mt-2.5 w-full">
        {errorText(error)}
      </Alert>
    )
  );
};

/** This person began to write, and did not publish it yet. */
export function OwnDraft({ article }: { article: Article }) {
  const { t } = useTranslation();
  const { user } = useSession();
  const { state } = useLocation();
  const [asks, setAsks] = useState(false);
  return (
    <>
      <Box
        actions={
          <>
            <Link to={`/handbook/${article.id}/edit`} state={state} className={buttonClass()}>
              {t("handbook.goOn")}
            </Link>
            <Button variant="secondary" onClick={() => setAsks(true)}>
              {t("handbook.write.discard")}
            </Button>
          </>
        }
      >
        <strong>{t("handbook.stillWriting")}</strong> <span>{t("handbook.write.onlyYou")}</span>
      </Box>
      {asks && (
        <ConfirmDialog title={t("handbook.write.discardTitle")} action={t("handbook.write.discard")} onClose={() => setAsks(false)} onConfirm={async () => (await openWriting(user!.id, article.id, article.draftId, startOf(article))).discard()}>
          {t("handbook.write.discardText")}
        </ConfirmDialog>
      )}
    </>
  );
}

/** What somebody said does not work. It stays here until somebody says that it is right again. */
export function Problem({ article, problem, said, asks }: { article: Article; problem: Article["problems"][number]; said: Sayings; /** Somebody just published: this can be over. */ asks: boolean }) {
  const { t } = useTranslation();
  const { user } = useSession();
  const { state } = useLocation();
  const { busy, error, change } = useChange(article);
  const [removes, setRemoves] = useState(false);
  const { id, by, at, text } = problem;
  const again = (
    <Button variant={asks ? "primary" : "secondary"} loading={busy} onClick={() => void change(() => patch<Article>(`${HANDBOOK}/checks/${id}`, { repaired: true }))}>
      {t("handbook.problem.again")}
    </Button>
  );
  return (
    <>
      <Box
        warns
        actions={
          <>
            {asks && again}
            <Link to={`/handbook/${article.id}/edit`} state={state} className={buttonClass("secondary")}>
              {t("handbook.problem.fix")}
            </Link>
            {!asks && again}
            {(by?.id === user!.id || hasRole(user, "admin")) && (
              <IconButton label={t("handbook.problem.remove")} onClick={() => setRemoves(true)} className="hover:bg-surface/50!">
                <Trash2 className="size-4" aria-hidden />
              </IconButton>
            )}
          </>
        }
      >
        <strong>{t(`handbook.problem.${article.kind}`, { name: by ? said.nameOf(by) : t("handbook.somebody"), ago: said.ago(at) })}</strong> <span>{text}</span> {asks && <strong className="block">{t("handbook.problem.asks")}</strong>}
      </Box>
      <Failed error={error} />
      {removes && (
        <ConfirmDialog title={t("handbook.problem.removeTitle")} action={t("handbook.problem.remove")} onClose={() => setRemoves(false)} onConfirm={async () => void showArticle(await del<Article>(`${HANDBOOK}/checks/${id}`))}>
          {t("handbook.problem.removeText")}
        </ConfirmDialog>
      )}
    </>
  );
}

export function PutAside({ article }: { article: Article }) {
  const { t } = useTranslation();
  const { busy, error, change } = useChange(article);
  return (
    <>
      <Box
        actions={
          <Button variant="secondary" loading={busy} onClick={() => void change(() => patch<Article>(articleUrl(article.id), { archived: false }))}>
            {t("handbook.aside.back")}
          </Button>
        }
      >
        <strong>{t("handbook.aside.is")}</strong> <span>{t("handbook.aside.text")}</span>
      </Box>
      <Failed error={error} />
    </>
  );
}

/** Right after somebody published. */
export function Published({ article, before, onClose }: { article: Article; /** The version from before. null: this is the first one, or nothing was changed. */ before: number | null; onClose: () => void }) {
  const { t } = useTranslation();
  const { busy, error, change } = useChange(article);
  const [isBack, setIsBack] = useState(false);
  return (
    <>
      <Alert tone="ok" onClose={onClose} className="mt-2.5 print:hidden">
        <span className="font-semibold">{t(isBack ? "handbook.published.isBack" : before === null ? "handbook.published.first" : "handbook.published.next")}</span>{" "}
        {before !== null && !isBack && (
          <button
            type="button"
            aria-disabled={busy}
            onClick={() =>
              void change(
                () => post<Article>(`${HANDBOOK}/versions/${before}/putback`, { baseVersionId: article.version.id }),
                () => setIsBack(true),
              )
            }
            className="min-h-6 font-semibold underline underline-offset-3 hover:decoration-2"
          >
            {t("handbook.published.back")}
          </button>
        )}
      </Alert>
      <Failed error={error} />
    </>
  );
}

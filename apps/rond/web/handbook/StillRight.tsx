import { Alert, Button, Field, Textarea, cx, del, intoSight, post, readDraft, useErrorText, useSaving, useSession, writeDraft } from "@rond/ui";
import { useCallback, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Article } from "../../shared/handbook/contract";
import { HANDBOOK, articleUrl, showArticle } from "./actions";
import { CheckRing, SecretWarning, type Sayings } from "./parts";
import { isOld } from "./list";

/** One call that changes an article, and what came of it. */
export function useChange(article: Article) {
  const { busy, error, save } = useSaving({ title: article.title, text: "sending.notDone" });
  const change = async (call: () => Promise<Article>, then?: (article: Article) => void) => {
    if (busy) return; // a button that is switched off loses the keyboard, so it only says that it is
    await save(async () => {
      const changed = await call();
      void showArticle(changed);
      then?.(changed);
    });
  };
  return { busy, error, change };
}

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

const NO_WORDS = { text: "" };
export type Answer = ReturnType<typeof useAnswer>;
/** What somebody says about an article: that it worked, or what went wrong. The same at the end of it and next to the steps. */
export function useAnswer(article: Article, { onYes, onUndo, onProblem }: { onYes: () => void; onUndo: () => void; onProblem: () => void }) {
  const { busy, error, change } = useChange(article);
  /** The number of the answer, to take it back. */
  const [yes, setYes] = useState<number | null>(null);
  /** The field for what goes wrong is open. */
  const { user } = useSession();
  // In the browser, as the ticks are: somebody looks something up on another page and comes back.
  const [me] = useState(user!.id);
  const [problem, setText] = useState(() => readDraft(me, `problem.${article.id}`, NO_WORDS).text);
  const [asks, setAsks] = useState(!!problem);
  const setProblem = (text: string) => {
    setText(text);
    writeDraft(me, `problem.${article.id}`, { text }, NO_WORDS);
  };
  const field = useRef<HTMLTextAreaElement>(null);
  /** The cursor goes to the field when somebody opens it, and not when it was still open: then the page would jump there. */
  const byHand = useRef(false);
  const put = useCallback((box: HTMLTextAreaElement | null) => {
    field.current = box;
    if (byHand.current) box?.focus();
  }, []);
  const checks = `${articleUrl(article.id)}/checks`;
  return {
    busy,
    error,
    yes,
    asks,
    problem,
    setProblem,
    field: put,
    open: () => {
      byHand.current = true;
      setAsks(true);
      field.current?.focus();
    },
    flip: () => {
      byHand.current = true;
      setAsks(!asks);
    },
    forget: () => setYes(null),
    sayYes: () =>
      void change(
        () => post<Article>(checks),
        ({ checked }) => {
          setYes(checked!.id);
          setAsks(false);
          onYes();
        },
      ),
    undo: () =>
      void change(
        () => del<Article>(`${HANDBOOK}/checks/${yes}`),
        () => {
          setYes(null);
          onUndo();
        },
      ),
    sayProblem: () =>
      void change(
        () => post<Article>(checks, { problem: problem.replace(/\s+/g, " ").trim() }),
        () => {
          setYes(null);
          setAsks(false);
          setProblem("");
          onProblem();
        },
      ),
  };
}

/** At the end of an article, for who just did what it says. */
export function StillRight({ article, answer, said }: { article: Article; answer: Answer; said: Sayings }) {
  const { t } = useTranslation();
  const { kind, checked, version } = article;
  const howto = kind === "howto";
  const isYes = answer.yes !== null;
  const isChanged = !!checked && version.at > checked.at;
  return (
    <section aria-label={t(`handbook.check.${kind}.title`)} className={cx("mt-11 flex flex-wrap items-center gap-x-4 gap-y-3 print:hidden", howto ? "rounded-lg bg-surface-2 px-6 py-5.5 max-md:-mx-1 max-md:p-5" : "border-t border-line pt-7")}>
      <CheckRing size={44} since={isChanged && !isYes ? null : (checked?.at ?? null)} stroke={isYes ? "stroke-accent" : undefined} />
      <div className="min-w-0 flex-[1_1_220px]">
        {howto && <h2 className="text-lg leading-snug tracking-tight">{t(isYes ? "handbook.check.round" : "handbook.check.howto.title")}</h2>}
        <p role="status" className="text-muted">
          {`${checked ? said.when(howto ? "worked" : "checked", checked) : t(`handbook.check.${kind}.never`)}. ${isChanged ? t(`handbook.check.${kind}.changed`) : checked && isOld(article) ? t("handbook.check.longAgo") : ""}`}
        </p>
      </div>
      {isYes ? (
        <button key="undo" type="button" aria-disabled={answer.busy} onClick={answer.undo} className="min-h-11 font-semibold text-link underline underline-offset-3 hover:decoration-2">
          {t("handbook.undo")}
        </button>
      ) : (
        <div key="say" className="flex flex-wrap gap-2.5 max-md:w-full max-md:*:flex-1">
          <Button variant="secondary" loading={answer.busy && !answer.asks} onClick={answer.sayYes}>
            {t(`handbook.check.${kind}.yes`)}
          </Button>
          <Button variant="secondary" aria-expanded={answer.asks} onClick={answer.flip}>
            {t(`handbook.check.${kind}.no`)}
          </Button>
        </div>
      )}
      {answer.asks && (
        <div className="w-full space-y-3">
          <Field label={t(`handbook.check.${kind}.what`)} hint={t("handbook.check.hint")} className="scroll-mt-6">
            {(f) => <Textarea {...f} ref={answer.field} rows={3} maxLength={300} placeholder={t(`handbook.check.${kind}.example`)} value={answer.problem} onChange={(e) => answer.setProblem(e.target.value)} />}
          </Field>
          <SecretWarning text={answer.problem} />
          <Button loading={answer.busy} disabled={!answer.problem.trim()} onClick={answer.sayProblem}>
            {t("handbook.check.pass")}
          </Button>
        </div>
      )}
      <Failed error={answer.error} />
    </section>
  );
}

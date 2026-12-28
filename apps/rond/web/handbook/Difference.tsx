import { Alert, ApiError, At, Button, LoadFailed, Loading, useLive } from "@rond/ui";
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { Article, Version, Written } from "../../shared/handbook/contract";
import { tidy } from "../../shared/handbook/text";
import { HANDBOOK } from "./actions";
import { Changes } from "./text/Changes";

/** Somebody else published while this person was writing: what they did, and what to do about it. */
export function Difference({ article, base, mine, name, onTaken, onPublish, discard }: { article: Article; /** The version that this person began with. */ base: number | null; mine: Written; /** Who published. null: that account is gone. */ name: string | null; onTaken: () => void; onPublish: () => void; discard: ReactNode }) {
  const { t } = useTranslation();
  const { data: before, error, refresh } = useLive<Version & Written>(base === null ? null : `${HANDBOOK}/versions/${base}`);
  const isGone = base === null || (error instanceof ApiError && error.status === 404);
  /** They go on, with the difference above their text to take things over from. */
  const [goesOn, setGoesOn] = useState(false);
  return (
    <section id="difference" tabIndex={-1} aria-label={t("handbook.difference.title")} className="space-y-4 rounded-lg border border-line bg-surface p-4 shadow-card md:p-6">
      <Alert tone="warn">
        <p className="flex justify-between gap-4 font-semibold">
          <span>{t(name ? "handbook.difference.by" : "handbook.difference.bySomebody", { name })}</span> <At iso={article.version.at} className="shrink-0 font-normal" />
        </p>
        <p>{t(goesOn ? "handbook.difference.take" : isGone ? "handbook.difference.mine" : "handbook.difference.theirs")}</p>
      </Alert>
      <div className="max-h-[50dvh] overflow-y-auto rounded-md border border-line p-4">
        {before || isGone ? <Changes before={before ?? article} after={before ? article : { ...mine, doc: tidy(mine.doc) }} /> : error ? <LoadFailed onRetry={refresh} /> : <Loading />}
      </div>
      <div className="flex flex-wrap items-center gap-2.5">
        {goesOn ? (
          <Button key="taken" onClick={onTaken}>
            {t("handbook.difference.taken")}
          </Button>
        ) : (
          <>
            <Button key="go" onClick={() => setGoesOn(true)}>
              {t("handbook.goOn")}
            </Button>
            <Button variant="secondary" onClick={onPublish}>
              {t("handbook.difference.publish")}
            </Button>
            {discard}
          </>
        )}
      </div>
      {!goesOn && <p className="text-small text-muted">{t("handbook.difference.kept")}</p>}
    </section>
  );
}

import { Alert, Button, Dialog, Field, Input, Select, cx } from "@rond/ui";
import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import type { Handbook } from "../../shared/handbook/contract";
import { useNameOf } from "../tickets/parts";
import type { Text } from "./draft";
import { isSameTitle } from "./list";
import { ArticleLink, useFrom } from "./parts";
import { template } from "./text/templates";

/** What somebody can begin with, drawn as a small page. */
const BEGIN = { explanation: "M12 12h40M12 26h72M12 36h60M12 52h20M42 52h12M64 52h20M12 62h72", howto: "M14 14h.1M14 36h.1M14 58h.1M30 14h50M30 36h42M30 58h50", empty: "M14 12v18" };

/** Nothing is sent yet: that begins with the first change on the page to write. */
export function NewArticle({ book, title: given = "", missing, onClose }: { book: Handbook; title?: string; /** The number of a title that is still to write. */ missing?: number; onClose: () => void }) {
  const { t } = useTranslation();
  const nameOf = useNameOf();
  const navigate = useNavigate();
  const from = useFrom();
  const group = useId();
  const box = useRef<HTMLDivElement>(null);
  const [title, setTitle] = useState(given);
  const [which, setWhich] = useState<keyof typeof BEGIN>("explanation");
  const [category, setCategory] = useState("");
  const [asked, setAsked] = useState(false);
  const same = title.trim() && book.articles.find((article) => isSameTitle(article.title, title));
  const begin = () => {
    if (!category) {
      setAsked(true);
      box.current!.querySelector("select")!.focus();
      return;
    }
    const start: Text = { baseVersionId: null, categoryId: Number(category), kind: which === "howto" ? "howto" : "explanation", title: title.trim(), alsoCalled: "", doc: template(which, t) };
    navigate(missing === undefined ? "/handbook/new" : `/handbook/${missing}/edit`, { state: { from, start } });
  };
  return (
    <Dialog
      title={t("handbook.new")}
      onClose={onClose}
      onSubmit={begin}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit">{t("handbook.begin.start")}</Button>
        </>
      }
    >
      <div ref={box} className="space-y-5">
        <div className="space-y-2">
          <Field label={t("handbook.write.title")}>{(f) => <Input {...f} maxLength={120} autoComplete="off" placeholder={t("handbook.write.titlePlaceholder")} value={title} onChange={(e) => setTitle(e.target.value)} />}</Field>
          {same && (
            <Alert>
              <span>{t("handbook.begin.same")}</span>{" "}
              <ArticleLink article={same.id} className="font-semibold underline underline-offset-3">
                {same.title}
              </ArticleLink>
            </Alert>
          )}
        </div>
        <fieldset className="grid grid-cols-[repeat(auto-fit,minmax(5.25rem,1fr))] gap-2.5">
          <legend className="mb-1.5 font-semibold">{t("handbook.begin.what")}</legend>
          {(Object.keys(BEGIN) as (keyof typeof BEGIN)[]).map((key) => (
            <label key={key} className="relative flex min-w-0 cursor-pointer flex-col gap-0.5 rounded-lg border border-line p-3 [overflow-wrap:anywhere] hover:border-brand-light has-checked:border-brand has-checked:bg-surface-2 has-checked:inset-ring-1 has-checked:inset-ring-brand has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-(--ui-focus) max-md:p-2.5">
              <input type="radio" name={group} checked={which === key} onChange={() => setWhich(key)} className="absolute opacity-0" />
              <svg viewBox="0 0 96 72" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" aria-hidden className={cx("mb-1.5 h-16 w-full max-md:h-11", which === key ? "text-link" : "text-muted")}>
                <path d={BEGIN[key]} />
              </svg>
              <span className="font-semibold">{t(`handbook.begin.${key}.name`)}</span>
              <span className="text-small text-muted">{t(`handbook.begin.${key}.text`)}</span>
            </label>
          ))}
        </fieldset>
        <Field label={t("handbook.write.category")} error={asked && !category && t("handbook.write.needCategory")}>
          {(f) => (
            <Select {...f} value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="">{t("handbook.write.pickCategory")}</option>
              {book.categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {nameOf(c.name)}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>
    </Dialog>
  );
}

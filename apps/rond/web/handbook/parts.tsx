import { Alert, Button, Field, Mono, PageHeader, Pill, Ring, Select, cx } from "@rond/ui";
import { ChevronLeft, FileText, List, Search, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useNavigationType, useSearchParams, type LinkProps } from "react-router-dom";
import type { ArticleRow, HandbookCategory, Kind, Person } from "../../shared/handbook/contract";
import { marked } from "../../shared/handbook/search";
import { shortNames } from "../tickets/names";
import { useNameOf } from "../tickets/parts";
import { ago, dayOf, daysSince, monthsSince } from "./dates";
import { isOld } from "./list";
import { looksSecret } from "./text/secret";

/** On a phone the button stands next to the title, and the sentence below both. */
export function Head({ title, intro, action }: { title: string; intro: string; action?: ReactNode }) {
  return (
    <>
      <PageHeader title={title} description={<span className="max-md:hidden">{intro}</span>} actions={action} />
      <p className="-mt-4 mb-5 text-muted md:hidden">{intro}</p>
    </>
  );
}

/** An explanation or a how-to: you see it everywhere, before you open it. */
export function KindIcon({ kind, className }: { kind: Kind; className?: string }) {
  const { t } = useTranslation();
  const Icon = kind === "howto" ? List : FileText;
  return <Icon role="img" aria-label={t(`handbook.kinds.${kind}`)} strokeWidth={1.8} className={cx("size-5 shrink-0", kind === "howto" ? "text-link" : "text-muted", className)} />;
}

/** Where somebody was searching: the word Handbook above an article goes back there, also after a few articles. */
export function useFrom() {
  const { pathname, search, state } = useLocation();
  return pathname === "/handbook" ? pathname + search : (state as { from?: string } | null)?.from;
}
export function ArticleLink({ article, ...link }: Omit<LinkProps, "to" | "state"> & { article: number }) {
  const from = useFrom();
  return <Link {...link} to={`/handbook/${article}`} state={{ from }} />;
}

/** The way back, above an article and what belongs to it. */
export const Back = ({ children, className, ...link }: LinkProps) => (
  <Link {...link} className={cx("-ml-2 inline-flex min-h-11 items-center gap-1 rounded-md pr-2 pl-1 font-semibold text-link hover:bg-surface-2", className)}>
    <ChevronLeft className="size-5 shrink-0" aria-hidden />
    <span className="min-w-0 [overflow-wrap:anywhere]">{children}</span>
  </Link>
);

/** Where an article or a link belongs. */
export function CategoryField({ categories = [], value, canBeNone, isMissing, disabled, onPick }: { categories?: readonly HandbookCategory[]; value: number | null; /** It has none yet. */ canBeNone: boolean; isMissing?: boolean; disabled?: boolean; onPick: (id: number | null) => void }) {
  const { t } = useTranslation();
  const nameOf = useNameOf();
  return (
    <Field label={t("handbook.write.category")} error={isMissing && t("handbook.write.needCategory")}>
      {(f) => (
        <Select {...f} disabled={disabled} value={value ?? ""} onChange={(e) => onPick(Number(e.target.value) || null)}>
          {canBeNone && <option value="">{t("handbook.write.pickCategory")}</option>}
          {categories.map((category) => (
            <option key={category.id} value={category.id}>
              {nameOf(category.name)}
            </option>
          ))}
        </Select>
      )}
    </Field>
  );
}

/** The words that somebody looked for stand out. */
export const Marked = ({ text, q }: { text: string; q: string }) => (
  <span key={`${q} ${text}`}>{marked(text, q).map((piece, i) => (piece.hit ? <mark key={i} className="rounded-sm bg-[color-mix(in_srgb,transparent,var(--brand-primary-light)_30%)] px-px text-fg">{piece.text}</mark> : piece.text))}</span>
);

export type Sayings = ReturnType<typeof useSayings>;
/** What goes in a sentence: who, and when. */
export function useSayings(people: (Person | null | undefined)[]) {
  const { t, i18n } = useTranslation();
  const names = shortNames(people.filter((person) => !!person));
  const nameOf = (person: Person) => names.get(person.id)!;
  return {
    nameOf,
    ago: (iso: string) => ago(iso, i18n.language),
    /** "Changed on 12 December, by Milan". Without a name when that account is gone. */
    when: (what: "changed" | "written" | "worked" | "checked", { at, by }: { at: string; by: Person | null }) => {
      const text = t(`handbook.when.${what}`, { when: daysSince(at) ? t("handbook.on", { day: dayOf(at, i18n.language) }) : ago(at, i18n.language) });
      return by ? t("handbook.by", { text, name: nameOf(by) }) : text;
    },
  };
}

/** Passwords do not belong in the handbook. This says so, and stops nobody. */
export function SecretWarning({ text }: { text: string }) {
  const { t } = useTranslation();
  const [word] = looksSecret(text);
  return (
    word && (
      <Alert tone="warn">
        <Mono className="text-sm! font-semibold [overflow-wrap:anywhere]">{word}</Mono> <span>{t("handbook.secret")}</span>
      </Alert>
    )
  );
}

/** How long ago somebody looked: closed in the first week, and a little further open every day after that. null: nobody did. */
export function CheckRing({ since, size = 20, stroke = "stroke-brand" }: { since: string | null; size?: number; stroke?: string }) {
  const days = since === null ? Infinity : daysSince(since);
  return (
    <svg width={size} height={size} viewBox="0 0 44 44" fill="none" strokeWidth={size > 30 ? 5 : 6} aria-hidden className="shrink-0 -rotate-90">
      <circle cx="22" cy="22" r="18" className="stroke-current opacity-25" />
      {since !== null && <circle cx="22" cy="22" r="18" strokeLinecap="round" strokeDasharray={`${days < 7 ? 120 : Math.max(9, 113 - days * 0.2)} 200`} className={cx("ring-arc", stroke)} />}
    </svg>
  );
}

/** Below a title in a list: where the word was found, that something is wrong, or that nobody looked for long. */
const Below = (p: ComponentProps<"span">) => <span {...p} className={cx("block pb-0.5 text-small font-normal", p.className ?? "text-muted")} />;

/** A row in a list of articles or links. */
export const ROW = "-mx-2 flex min-h-12 items-start gap-3 rounded-md px-2 py-2.5 text-left text-base leading-6 font-medium transition-colors hover:bg-surface-2 hover:text-link md:min-h-11 md:text-[0.9375rem]";
/** The titles in a category. */
export function ArticleRows({ articles, nameOf, q = "" }: { articles: (ArticleRow & { found?: { in: "alsoCalled" | "text"; line: string } })[]; nameOf: (person: Person) => string; /** What to mark. */ q?: string }) {
  const { t } = useTranslation();
  return (
    <ul>
      {articles.map((article) => (
        <li key={article.id}>
          <ArticleLink article={article.id} className={ROW}>
            <KindIcon kind={article.kind} className="mt-0.5" />
            <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
              <Marked text={article.title} q={q} />
              {article.found && (
                <Below>
                  {article.found.in === "alsoCalled" && <span>{`${t("handbook.alsoCalled")}: `}</span>}
                  <Marked text={article.found.line} q={q} />
                </Below>
              )}
              {article.problem && <Below className="font-medium! text-bad">{article.problem.by ? t("handbook.wrong", { name: nameOf(article.problem.by) }) : t("handbook.wrongSomebody")}</Below>}
              {isOld(article) && <Below>{t("handbook.old", { count: monthsSince(article.lookedAt) })}</Below>}
              {article.archived && q !== "" && <Below>{t("handbook.aside.short")}</Below>}
            </span>
          </ArticleLink>
        </li>
      ))}
    </ul>
  );
}

/** What somebody looks for is in the address, so a link and the button Back work: ?q=intercom&kind=howto. */
export function useAsked() {
  const { key, search } = useLocation();
  const back = useNavigationType() === "POP";
  const [params, setParams] = useSearchParams();
  const show = useCallback(
    (values: Record<string, string | null>) =>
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
  // This page in the menu, pressed on the page itself: everything again, from the top.
  useEffect(() => {
    if (!search && !back) window.scrollTo(0, 0);
  }, [key]);
  return { q: (params.get("q") ?? "").trim(), params, show };
}

/** There are categories, but nothing is in them yet. */
export const Empty = ({ text, action, onClick }: { text: string; action: string; onClick: () => void }) => (
  <div className="flex flex-col items-center gap-4 pt-10 pb-6 text-center">
    <Ring value={0.06} size={64} />
    <p className="max-w-prose font-semibold">{text}</p>
    <Button onClick={onClick}>{action}</Button>
  </div>
);

interface SearchProps {
  label: string;
  /** What to look for, from the address of the page. */
  query: string;
  /** What came out of it, for who cannot see the list change. */
  outcome: string | null;
  onQuery: (query: string) => void;
  onEnter: (query: string) => void;
}
/**
 * What somebody looks for goes into the address a moment after the last key. What comes out of it, such as with the
 * button Back, goes into the field. Apart from the list, so a key does not draw all of that again.
 */
export function SearchField({ label, query, outcome, onQuery, onEnter }: SearchProps) {
  const { t } = useTranslation();
  const [text, setText] = useState(query);
  const field = useRef<HTMLInputElement>(null);
  const sent = useRef(query);
  const wanted = text.trim();
  const send = () => {
    sent.current = wanted;
    onQuery(wanted);
  };
  useEffect(() => {
    if (query === sent.current) return;
    sent.current = query;
    setText(query);
  }, [query]);
  useEffect(() => {
    if (wanted === query) return;
    const timer = setTimeout(send, 200);
    return () => clearTimeout(timer);
  }, [wanted, query, onQuery]);
  return (
    <div className="flex min-h-14 min-w-0 flex-[1_1_380px] items-center gap-3 rounded-lg border border-line bg-surface pr-1.5 pl-4.5 text-muted shadow-card focus-within:outline-3 focus-within:outline-offset-1 focus-within:outline-(--ui-focus) max-md:basis-full">
      <Search className="size-5 shrink-0" strokeWidth={1.8} aria-hidden />
      <input
        ref={field}
        type="search"
        enterKeyHint="search"
        autoComplete="off"
        maxLength={200}
        aria-label={label}
        placeholder={label}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          if (wanted !== query) send();
          onEnter(wanted);
        }}
        className="h-13 min-w-0 flex-1 appearance-none bg-transparent text-[1.0625rem] text-fg outline-none placeholder:text-muted [&::-webkit-search-cancel-button]:hidden"
      />
      {text && (
        <button
          type="button"
          aria-label={t("handbook.clear")}
          onClick={() => {
            setText("");
            field.current!.focus();
          }}
          className="grid size-11 shrink-0 place-items-center rounded-md hover:bg-surface-2 hover:text-fg"
        >
          <X className="size-5" strokeWidth={1.8} aria-hidden />
        </button>
      )}
      <p role="status" className="sr-only">
        {outcome}
      </p>
    </div>
  );
}

/** The choices next to the field to search in. On a phone they stand on a line of their own that scrolls sideways. */
export const Filters = ({ label, children }: { label: string; children: ReactNode }) => (
  <div role="group" aria-label={label} className="flex gap-2.5 max-md:-mx-4 max-md:w-[calc(100%+2rem)] max-md:gap-2 max-md:overflow-x-auto max-md:px-4 max-md:py-1 max-md:-my-1 max-md:[scrollbar-width:none]">
    {children}
  </div>
);
export function Filter({ on, icon, count, onClick, children }: { on: boolean; icon?: ReactNode; count: number; onClick: () => void; children: ReactNode }) {
  return (
    <Pill on={on} onClick={onClick} className={cx("inline-flex min-h-12! shrink-0 items-center gap-2 px-4! text-sm! whitespace-nowrap max-md:gap-1.5 max-md:px-3!", on && "[&_svg]:text-inherit!")}>
      {icon}
      <span>{children}</span> <span className="tabular-nums">{count}</span>
    </Pill>
  );
}

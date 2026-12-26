import { cx, useLive } from "@rond/ui";
import { ChevronRight } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation } from "react-router-dom";
import type { Article, Handbook } from "../../shared/handbook/contract";
import { headingsOf } from "../../shared/handbook/text";
import { useNameOf } from "../tickets/parts";
import { HANDBOOK } from "./actions";
import { groupsOf, inOrder } from "./list";
import { ArticleLink, KindIcon } from "./parts";

const STAYS = "sticky top-[calc(var(--standstill,0px)+1.5rem)] max-h-[calc(100dvh-3rem)] overflow-y-auto [scrollbar-width:thin] print:hidden";
const ROW = "flex w-full items-center gap-2 rounded-md p-2 text-left leading-[1.35] [overflow-wrap:anywhere] transition-colors hover:bg-surface-2 pointer-coarse:min-h-11";
const rowOf = (on: boolean) => cx(ROW, on ? "bg-surface-2 font-semibold" : "text-muted hover:text-fg");

/** The contents of the handbook, next to an article. Only its own category is open. */
export function Tree({ article, className }: { article: Article; className: string }) {
  const { t } = useTranslation();
  const nameOf = useNameOf();
  const { data: book } = useLive<Handbook>(HANDBOOK);
  const [open, setOpen] = useState<ReadonlySet<number>>(new Set([article.categoryId]));
  const nav = useRef<HTMLElement>(null);
  const isThere = !!book;
  // In a long list this article can be out of sight.
  useEffect(() => {
    const own = nav.current!.querySelector<HTMLElement>("[aria-current]");
    if (own) nav.current!.scrollTop = own.offsetTop - nav.current!.clientHeight / 2;
  }, [isThere]);
  const flip = (id: number) => {
    const next = new Set(open);
    if (!next.delete(id)) next.add(id);
    setOpen(next);
  };
  return (
    <nav ref={nav} aria-label={t("handbook.contents")} className={cx(STAYS, className)}>
      {book &&
        groupsOf(book.categories, inOrder(book.articles.filter((other) => !other.archived))).map(({ category, items }) => (
          <div key={category.id}>
            <button type="button" aria-expanded={open.has(category.id)} onClick={() => flip(category.id)} className={cx(ROW, "min-h-10 font-semibold")}>
              <ChevronRight className={cx("size-4 shrink-0 text-muted transition-transform", open.has(category.id) && "rotate-90")} aria-hidden />
              <span className="min-w-0">{nameOf(category.name)}</span>
            </button>
            {open.has(category.id) && (
              <ul className="pb-2.5 pl-6">
                {items.map((item) => (
                  <li key={item.id}>
                    <ArticleLink article={item.id} aria-current={item.id === article.id ? "page" : undefined} className={cx(rowOf(item.id === article.id), "min-h-10")}>
                      <span className="min-w-0 flex-1">{item.title}</span>
                      {item.kind === "howto" && <KindIcon kind="howto" className="size-4!" />}
                    </ArticleLink>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))}
    </nav>
  );
}

/** The headings of an article. The one that somebody is reading stands out. */
export function OnThisPage({ headings, className }: { headings: ReturnType<typeof headingsOf>; className: string }) {
  const { t } = useTranslation();
  const { state } = useLocation();
  const [current, setCurrent] = useState<string | null>(null);
  // Not a moment later: a page that makes room for the next one still scrolls to the top.
  useLayoutEffect(() => {
    const look = () => {
      const atEnd = window.scrollY > 0 && window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;
      const above = headings.filter(({ id }) => document.getElementById(id)!.getBoundingClientRect().top < 140);
      setCurrent((atEnd ? headings : above).at(-1)?.id ?? null);
    };
    look();
    window.addEventListener("scroll", look, { passive: true });
    return () => window.removeEventListener("scroll", look);
  }, [headings]);
  return (
    <nav aria-labelledby="on-this-page" className={cx(STAYS, className)}>
      <h2 id="on-this-page" className="px-2 pt-3 pb-1.5 font-sans text-small leading-snug font-semibold">
        {t("handbook.onThisPage")}
      </h2>
      <ul>
        {headings.map(({ id, text }) => (
          <li key={id}>
            <Link to={`#${id}`} replace state={state} aria-current={id === current ? "location" : undefined} className={cx(rowOf(id === current), "min-h-9 text-small")}>
              {text}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

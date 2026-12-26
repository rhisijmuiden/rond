import { Mono } from "@rond/ui";
import { ExternalLink } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { Article } from "../../shared/handbook/contract";
import { shortUrl } from "./links";
import { ArticleLink, KindIcon } from "./parts";

const ROW = "-mx-2 flex min-h-11 items-start gap-2.5 rounded-md p-2 leading-normal font-semibold transition-colors hover:bg-surface-2";
const Column = ({ title, children }: { title: string; children: ReactNode }) => (
  <div className="min-w-0">
    <h3 className="pb-1.5 font-sans text-small font-semibold text-muted">{title}</h3>
    <ul>{children}</ul>
  </div>
);

/** What somebody needs with this article: the links that belong to it, and the articles that it speaks of. */
export function GoesWith({ article }: { article: Article }) {
  const { t } = useTranslation();
  const related = article.related.filter((other) => !other.archived);
  if (article.links.length + related.length === 0) return null;
  return (
    <section aria-labelledby="goes-with" className="mt-11 break-inside-avoid border-t border-line pt-7">
      <h2 id="goes-with" className="text-lg leading-snug tracking-tight">
        {t("handbook.goesWith")}
      </h2>
      <div className="mt-3 grid grid-cols-[repeat(auto-fit,minmax(min(100%,220px),1fr))] gap-x-7 gap-y-4">
        {article.links.length > 0 && (
          <Column title={t("links.title")}>
            {article.links.map((link) => (
              <li key={link.id}>
                <a href={link.url} target="_blank" rel="noopener noreferrer" className={ROW}>
                  <ExternalLink className="mt-0.5 size-5 shrink-0 text-link" strokeWidth={1.8} aria-hidden />
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    <span>{link.name}</span>
                    <Mono className="line-clamp-2 font-normal text-muted print:line-clamp-none">{shortUrl(link.url)}</Mono>
                    {link.onlyHere && <span className="block text-small font-normal text-muted">{t("links.onlyHere")}</span>}
                  </span>
                </a>
              </li>
            ))}
          </Column>
        )}
        {related.length > 0 && (
          <Column title={t("handbook.readAsWell")}>
            {related.map((other) => (
              <li key={other.id}>
                <ArticleLink article={other.id} className={ROW}>
                  <KindIcon kind={other.kind} className="mt-0.5 text-link!" />
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    <span>{other.title}</span>
                    <span aria-hidden className="block text-small font-normal text-muted">
                      {t(`handbook.kinds.${other.kind}`) + (other.steps > 0 ? `, ${t("handbook.steps.count", { count: other.steps })}` : "")}
                    </span>
                  </span>
                </ArticleLink>
              </li>
            ))}
          </Column>
        )}
      </div>
    </section>
  );
}

import { refreshLive, setLive } from "@rond/ui";
import type { Article } from "../../shared/handbook/contract";

export const HANDBOOK = "/api/handbook";
export const articleUrl = (id: number | string) => `${HANDBOOK}/articles/${id}`;

/** Every call that changes an article answers with the new one: show it, and let the lists follow. */
export function showArticle(article: Article) {
  const url = articleUrl(article.id);
  setLive(url, article);
  return refreshLive(HANDBOOK, url);
}

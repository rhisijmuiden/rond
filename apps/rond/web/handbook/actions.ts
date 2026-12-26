import { ApiError, del, get, refreshLive, setLive } from "@rond/ui";
import type { Article, Missing } from "../../shared/handbook/contract";

export const HANDBOOK = "/api/handbook";
export const articleUrl = (id: number | string) => `${HANDBOOK}/articles/${id}`;

/** Every call that changes an article answers with the new one: show it, and let the lists follow. */
export function showArticle(article: Article) {
  const url = articleUrl(article.id);
  setLive(url, article);
  return refreshLive(HANDBOOK, url);
}

/** Takes a title off the list. The list on the screen can be old: what a colleague wrote meanwhile stays, and what is gone is gone. */
export async function dropTitle(id: number) {
  try {
    if (!("version" in (await get<Article | Missing>(articleUrl(id))))) await del(articleUrl(id));
  } catch (e) {
    if (!(e instanceof ApiError && e.status === 404)) throw e;
  }
}

import { ApiError, del, refreshLive, setLive } from "@rond/ui";
import type { Article } from "../../shared/handbook/contract";

export const HANDBOOK = "/api/handbook";
export const articleUrl = (id: number | string) => `${HANDBOOK}/articles/${id}`;

/** Every call that changes an article answers with the new one: show it, and let the lists follow. */
export function showArticle(article: Article) {
  const url = articleUrl(article.id);
  setLive(url, article);
  return refreshLive(HANDBOOK, url);
}

/** Takes a title off the list. When it is not there any more, a colleague was first, or wrote it. */
export async function dropTitle(id: number) {
  try {
    await del(`${HANDBOOK}/to-write/${id}`);
  } catch (e) {
    if (!(e instanceof ApiError && e.status === 404)) throw e;
  }
}

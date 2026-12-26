import type { ArticleRow, HandbookCategory, Kind } from "../../shared/handbook/contract";
import { fold } from "../../shared/handbook/search";
import { monthsSince } from "./dates";

export const KINDS: Kind[] = ["explanation", "howto"];

/** Explanations first, then how-tos, both by the alphabet. */
export const inOrder = <T extends Pick<ArticleRow, "kind" | "title">>(articles: readonly T[]) =>
  [...articles].sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) || a.title.localeCompare(b.title, undefined, { numeric: true }));

/** What stands in each category, without the empty ones. The categories stay in the order that is given. */
export const groupsOf = <T extends { categoryId: number }>(categories: readonly HandbookCategory[], items: readonly T[]) =>
  categories.map((category) => ({ category, items: items.filter((item) => item.categoryId === category.id) })).filter((group) => group.items.length > 0);

/** After a search the category with the best one comes first. */
export const byBest = (categories: readonly HandbookCategory[], items: readonly { categoryId: number }[]) => {
  const place = (category: HandbookCategory) => items.findIndex((item) => item.categoryId === category.id);
  return [...categories].sort((a, b) => place(a) - place(b));
};

/** Nobody said for a year whether it is still right. */
export const isOld = ({ lookedAt }: Pick<ArticleRow, "lookedAt">) => monthsSince(lookedAt) >= 12;

/** Whether two titles are the same to who reads them. */
export const isSameTitle = (a: string, b: string) => fold(a.trim().replace(/\s+/g, " ")) === fold(b.trim().replace(/\s+/g, " "));

const point = (degrees: number) => {
  const angle = (degrees * Math.PI) / 180;
  return `${(100 + 82 * Math.sin(angle)).toFixed(2)} ${(100 - 82 * Math.cos(angle)).toFixed(2)}`;
};
/** The ring on the start page, in a square of 200: a piece for every article, clockwise from the top, with more room between two categories. */
export function piecesOf<T>(groups: readonly (readonly T[])[]) {
  const each = (360 - 6 * groups.length) / groups.flat().length;
  const open = Math.min(1.6, each / 4);
  let turn = 0;
  return groups.flatMap((items) => {
    turn += 6;
    return items.map((item) => {
      const path = `M${point(turn)}A82 82 0 ${each - open > 180 ? 1 : 0} 1 ${point(turn + each - open)}`;
      turn += each;
      return { item, path };
    });
  });
}

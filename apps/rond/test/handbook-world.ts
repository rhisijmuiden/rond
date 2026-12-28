/** Short ways to write an article and to publish it, for the tests of the handbook. */
import type { Article, Draft } from "../shared/handbook/contract.ts";
import { ok, type Somebody, type TestPlatform } from "./helpers.ts";

const text = (words: string, href?: string) => ({ type: "text", text: words, ...(href && { marks: [{ type: "link", attrs: { href } }] }) });
export const p = (words = "", href?: string) => ({ type: "paragraph", ...(words && { content: [text(words, href)] }) });
export const image = (id: string) => ({ type: "image", attrs: { id, alt: "", width: 640, height: 480 } });
export const steps = (...names: string[]) => ({ type: "orderedList", content: names.map((name) => ({ type: "listItem", content: [p(name)] })) });
export const doc = (...content: unknown[]) => ({ type: "doc", v: 1, content });

/** Makes the handbook empty again, so that not every test needs a server of its own. The numbers begin at 1. */
export function emptyHandbook(t: TestPlatform) {
  t.p.ctx.db.exec(`DELETE FROM article_drafts; DELETE FROM links; DELETE FROM articles; DELETE FROM handbook_categories; DELETE FROM attachments;
                   DELETE FROM sqlite_sequence WHERE name LIKE 'article%' OR name IN ('links', 'handbook_categories');`);
}
/** Main categories, without an administrator. */
export const addCategories = (t: TestPlatform, ...names: string[]) =>
  names.map((name, i) => Number(t.p.ctx.db.prepare("INSERT INTO handbook_categories (name_en, name_nl, position) VALUES (?, ?, ?)").run(name, name, i + 1).lastInsertRowid));

export type Fields = Partial<Omit<Draft, "id" | "savedAt" | "doc"> & { doc: unknown }>;
export const fields = (more: Fields = {}) => ({ articleId: null, baseVersionId: null, categoryId: 1, kind: "explanation", title: "The mixer", alsoCalled: "", doc: doc(p("On the desk")), ...more });

export const draft = (who: Somebody, more?: Fields) => ok<Draft>(who("POST", "/api/handbook/drafts", fields(more)), 201);
type Mark = Pick<Draft, "id" | "savedAt">;
export const save = (who: Somebody, { id, savedAt }: Mark, more: Fields) => who("PUT", `/api/handbook/drafts/${id}`, { savedAt, ...more });
/** What to save or publish with after this. */
export const saved = async (who: Somebody, { id, savedAt }: Mark, more: Fields): Promise<Mark> => ({ id, ...(await ok<{ savedAt: string }>(save(who, { id, savedAt }, more))) });
export const publish = (who: Somebody, { id, savedAt }: Mark) => who("POST", `/api/handbook/drafts/${id}/publish`, { savedAt });

/** A new article. */
export const written = async (who: Somebody, more?: Fields) => ok<Article>(publish(who, await draft(who, more)));
/** A change of the version that somebody has in front of them. */
export const changed = (who: Somebody, { id, version, kind, title, alsoCalled, doc }: Article, more: Fields) =>
  written(who, { articleId: id, baseVersionId: version.id, categoryId: null, kind, title, alsoCalled, doc, ...more });
export const read = (who: Somebody, id: number) => ok<Article>(who("GET", `/api/handbook/articles/${id}`));

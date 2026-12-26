import { HttpError, line, requireRole, type Db, type Platform, type SessionUser } from "@rond/platform";
import type { FastifyInstance, FastifyRequest } from "fastify";
import * as z from "zod";
import type { Article, ArticleRow, Found, Handbook, Link, Missing, ToWrite } from "../../shared/handbook/contract.js";
import type { Doc } from "../../shared/handbook/format.js";
import { find, fold, foldLink, lineWith, type Folded } from "../../shared/handbook/search.js";
import { searchText } from "../../shared/handbook/text.js";
import { peopleById } from "../people.js";
import { mayReadArticle, newestVersion, published, type Reader } from "./access.js";
import { mainCategories } from "./categories.js";
import { allLinks } from "./links.js";
import type { Pictures } from "./pictures.js";

type IdParam = { Params: { id: string } };
interface CheckRow {
  id: number;
  article_id: number;
  user_id: number | null;
  at: string;
  problem: string | null;
  repaired_at: string | null;
}

/** Whoever sends the same thing again after this did not get the answer. */
export const aWhileAgo = () => new Date(Date.now() - 10 * 60_000).toISOString();

/**
 * After something was destroyed. SQLite writes in a second file first, and the words stand there until that one is empty.
 * Not in a transaction. When it cannot be done now, the next time does it.
 */
export const emptyLog = (db: Db) => db.exec("PRAGMA wal_checkpoint(TRUNCATE)");

/** All articles, for the lists. */
function articleRows(db: Db, user: Reader): ArticleRow[] {
  type Row = Omit<ArticleRow, "problem" | "archived"> & { archived: number; problemId: number | null; problemBy: number | null };
  const rows = db
    .prepare(
      `SELECT a.id, a.title, a.kind, a.category_id AS categoryId, a.steps, a.archived, p.id AS problemId, p.user_id AS problemBy,
              COALESCE((SELECT MAX(MAX(at, COALESCE(repaired_at, at))) FROM article_checks WHERE article_id = a.id), a.created_at) AS lookedAt
         FROM articles a
         LEFT JOIN article_checks p ON p.id = (SELECT MIN(id) FROM article_checks WHERE article_id = a.id AND problem IS NOT NULL AND repaired_at IS NULL)
        WHERE a.kind IS NOT NULL ORDER BY a.id`,
    )
    .all() as unknown as Row[];
  const person = peopleById(db, rows.map((a) => a.problemBy));
  return rows
    .filter((a) => mayReadArticle(user, a))
    .map(({ problemId, problemBy, archived, ...a }) => ({ ...a, problem: problemId === null ? null : { by: person(problemBy) }, archived: archived === 1 }));
}

/** The titles that are still to write, newest first. */
export function toWrite(db: Db, user: Reader): ToWrite[] {
  const rows = db.prepare("SELECT id, title, created_by, created_at FROM articles WHERE kind IS NULL ORDER BY id DESC").all() as { id: number; title: string; created_by: number | null; created_at: string }[];
  const person = peopleById(db, rows.map((a) => a.created_by));
  return rows.filter((a) => mayReadArticle(user, a)).map((a) => ({ id: a.id, title: a.title, by: person(a.created_by), at: a.created_at }));
}

/** Which articles a text has a link to, also when it is to a place in one. What somebody typed cannot look like this: the quotes in it have a \ before them. */
const linksTo = (json: string) => new Set([...json.matchAll(/"href":"\/handbook\/(\d+)/g)].map((m) => Number(m[1])));

/** Which articles have a link to this one. */
function linkedFrom(db: Db, id: number) {
  const rows = db
    .prepare("SELECT a.id, v.doc FROM articles a JOIN article_versions v ON v.id = (SELECT MAX(id) FROM article_versions WHERE article_id = a.id) WHERE instr(v.doc, ?) > 0")
    .all(`"href":"/handbook/${id}`) as { id: number; doc: string }[];
  return rows.filter((a) => linksTo(a.doc).has(id)).map((a) => a.id); // 120 begins with 12 too
}

function writers(db: Db, me: SessionUser, articleId: number): Pick<Article, "writing" | "draftId"> {
  const drafts = db.prepare("SELECT id, user_id, saved_at FROM article_drafts WHERE article_id = ? ORDER BY id").all(articleId) as { id: number; user_id: number; saved_at: string }[];
  const anHourAgo = new Date(Date.now() - 60 * 60_000).toISOString();
  const others = drafts.filter((d) => d.user_id !== me.id && d.saved_at > anHourAgo).map((d) => d.user_id);
  const person = peopleById(db, others);
  return { writing: others.map((id) => person(id)!), draftId: drafts.find((d) => d.user_id === me.id)?.id ?? null };
}

export function showArticle(db: Db, me: SessionUser, id: number): Article {
  const { doc, ...version } = published(db, me, id);
  const checks = db.prepare("SELECT * FROM article_checks WHERE article_id = ? ORDER BY id").all(id) as unknown as CheckRow[];
  const checked = checks.findLast((c) => c.problem === null);
  const person = peopleById(db, [version.author_id, ...checks.map((c) => c.user_id)]);
  const rows = articleRows(db, me);
  const near = new Set([...linksTo(doc), ...linkedFrom(db, id)]);
  return {
    ...rows.find((a) => a.id === id)!,
    alsoCalled: version.also_called,
    doc: JSON.parse(doc) as Doc,
    version: { id: version.id, by: person(version.author_id), at: version.created_at },
    checked: checked ? { id: checked.id, by: person(checked.user_id), at: checked.at } : null,
    problems: checks.filter((c) => c.problem !== null && c.repaired_at === null).map((c) => ({ id: c.id, by: person(c.user_id), at: c.at, text: c.problem! })),
    links: allLinks(db).filter((l) => l.articleId === id || doc.includes(`"href":${JSON.stringify(l.url)}`)),
    related: rows.filter((a) => a.id !== id && near.has(a.id)),
    ...writers(db, me, id),
  };
}

function search(db: Db, user: Reader, q: string): Found {
  const rows = db.prepare("SELECT id, also_called AS alsoCalled, search FROM articles").all() as { id: number; alsoCalled: string; search: string }[];
  const words = new Map(rows.map((row) => [row.id, row]));
  // Articles and links in one list, or the links would come with "Did you mean" while there is an article that has the word.
  type Item = { article?: ArticleRow; link?: Link; folded: Folded; last?: boolean };
  const items = [
    ...articleRows(db, user).map((article): Item => {
      const { alsoCalled, search } = words.get(article.id)!;
      return { article, folded: [fold(article.title), fold(alsoCalled), search], last: article.archived };
    }),
    ...allLinks(db).map((link): Item => ({ link, folded: foldLink(link) })),
  ];
  const { found, loose } = find(items, q);
  /** Where the word stands when it is not in the title. */
  const place = ({ id, title }: ArticleRow): Found["articles"][number]["found"] => {
    const version = published(db, user, id);
    const alsoCalled = lineWith(version.also_called, title, q);
    if (alsoCalled) return { in: "alsoCalled", line: alsoCalled };
    const text = lineWith(searchText(JSON.parse(version.doc) as Doc), title, q);
    return text ? { in: "text", line: text } : undefined;
  };
  return {
    articles: found.flatMap(({ article }) => (article ? [{ ...article, found: loose ? undefined : place(article) }] : [])),
    links: found.flatMap(({ link }) => (link ? [link] : [])),
    loose,
  };
}

export function registerArticles(server: FastifyInstance, { ctx: { db } }: Platform, pictures: Pictures) {
  server.get("/api/handbook", async (req): Promise<Handbook> => ({
    categories: mainCategories(db),
    articles: articleRows(db, req.user),
    toWrite: toWrite(db, req.user),
    drafts: db.prepare("SELECT id, article_id AS articleId, title FROM article_drafts WHERE user_id = ? ORDER BY saved_at DESC").all(req.user!.id) as unknown as Handbook["drafts"],
  }));

  server.get("/api/handbook/search", async (req) => search(db, req.user, z.object({ q: z.string().max(200) }).parse(req.query).q));

  server.get<IdParam>("/api/handbook/articles/:id", async (req): Promise<Article | Missing> => {
    const id = Number(req.params.id);
    if (newestVersion(db, req.user, id)) return showArticle(db, req.user!, id);
    return { ...toWrite(db, req.user).find((a) => a.id === id)!, ...writers(db, req.user!, id) };
  });

  server.patch<IdParam>("/api/handbook/articles/:id", async (req) => {
    const { article_id: id } = published(db, req.user, Number(req.params.id));
    req.about = { article: id };
    const { archived } = z.object({ archived: z.boolean() }).parse(req.body);
    db.prepare("UPDATE articles SET archived = ? WHERE id = ?").run(Number(archived), id);
    return showArticle(db, req.user!, id);
  });

  server.delete<IdParam>("/api/handbook/articles/:id", async (req) => {
    const { article_id: id } = published(db, req.user, Number(req.params.id));
    req.about = { article: id };
    requireRole(req, "admin");
    const had = pictures.held("version_id IN (SELECT id FROM article_versions WHERE article_id = ?)", id);
    db.prepare("DELETE FROM articles WHERE id = ?").run(id);
    pictures.release(had);
    emptyLog(db);
    return { ok: true };
  });

  server.post("/api/handbook/to-write", async (req, reply) => {
    const { title } = z.object({ title: line(0, 120) }).parse(req.body);
    if (!title) throw new HttpError(400, "article_title_required");
    const there = [...articleRows(db, req.user), ...toWrite(db, req.user)].find((a) => fold(a.title) === fold(title));
    if (there) return { id: there.id };
    const id = Number(db.prepare("INSERT INTO articles (title, created_by, created_at) VALUES (?, ?, ?)").run(title, req.user!.id, new Date().toISOString()).lastInsertRowid);
    req.about = { article: id };
    reply.status(201);
    return { id };
  });

  /** Not a part of deleting an article: on an old list a title can stand that a colleague wrote meanwhile. */
  server.delete<IdParam>("/api/handbook/to-write/:id", async (req) => {
    const id = Number(req.params.id);
    if (newestVersion(db, req.user, id)) throw new HttpError(404, "not_found");
    req.about = { article: id };
    if (linkedFrom(db, id).length) throw new HttpError(409, "article_linked");
    db.prepare("DELETE FROM articles WHERE id = ?").run(id);
    emptyLog(db);
    return { ok: true };
  });

  server.post<IdParam>("/api/handbook/articles/:id/checks", async (req) => {
    const { article_id: id, created_at: since } = published(db, req.user, Number(req.params.id));
    req.about = { article: id };
    const { problem = null } = z.object({ problem: line(1, 300).optional() }).parse(req.body ?? {});
    const me = req.user!;
    // The same answer again, but not when there is another text since.
    const same = db.prepare("SELECT 1 FROM article_checks WHERE article_id = ? AND user_id = ? AND problem IS ? AND repaired_at IS NULL AND at >= MAX(?, ?)").get(id, me.id, problem, aWhileAgo(), since);
    if (!same) db.prepare("INSERT INTO article_checks (article_id, user_id, at, problem) VALUES (?, ?, ?, ?)").run(id, me.id, new Date().toISOString(), problem);
    return showArticle(db, me, id);
  });

  const checkOf = (req: FastifyRequest<IdParam>) => {
    const check = db.prepare("SELECT * FROM article_checks WHERE id = ?").get(Number(req.params.id)) as CheckRow | undefined;
    if (!check) throw new HttpError(404, "not_found");
    published(db, req.user, check.article_id);
    req.about = { article: check.article_id };
    return check;
  };

  server.patch<IdParam>("/api/handbook/checks/:id", async (req) => {
    const check = checkOf(req);
    const { repaired } = z.object({ repaired: z.boolean() }).parse(req.body);
    if (check.problem === null) throw new HttpError(404, "not_found");
    if (repaired !== (check.repaired_at !== null)) db.prepare("UPDATE article_checks SET repaired_at = ? WHERE id = ?").run(repaired ? new Date().toISOString() : null, check.id);
    return showArticle(db, req.user!, check.article_id);
  });

  server.delete<IdParam>("/api/handbook/checks/:id", async (req) => {
    const check = checkOf(req);
    if (check.user_id !== req.user!.id) requireRole(req, "admin");
    db.prepare("DELETE FROM article_checks WHERE id = ?").run(check.id);
    emptyLog(db); // there can be a password in what somebody said
    return showArticle(db, req.user!, check.article_id);
  });
}

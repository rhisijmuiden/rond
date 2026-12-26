import { HttpError, line, requireRole, type Db, type Platform } from "@rond/platform";
import type { FastifyInstance, FastifyRequest } from "fastify";
import * as z from "zod";
import type { Link, Links } from "../../shared/handbook/contract.js";
import { safeHref } from "../../shared/handbook/format.js";
import { rowId } from "../input.js";
import { peopleById } from "../people.js";
import { mayReadArticle } from "./access.js";
import { isMainCategory, mainCategories } from "./categories.js";

type IdParam = { Params: { id: string } };
interface LinkRow {
  id: number;
  category_id: number;
  article_id: number | null;
  name: string;
  url: string;
  purpose: string;
  also_called: string;
  only_here: number;
  changed_by: number | null;
  changed_at: string | null;
}

const fields = z.object({
  categoryId: rowId,
  name: line(1, 80),
  url: z.string(),
  purpose: line(0, 200),
  alsoCalled: line(0, 200),
  onlyHere: z.boolean(),
  articleId: rowId.nullable(),
});
type Fields = z.infer<typeof fields>;
const newLink = fields.partial({ purpose: true, alsoCalled: true, onlyHere: true, articleId: true });
const EMPTY = { purpose: "", alsoCalled: "", onlyHere: false, articleId: null };
const columns = (l: Fields) => [l.categoryId, l.articleId, l.name, l.url, l.purpose, l.alsoCalled, Number(l.onlyHere)];

export function allLinks(db: Db): Link[] {
  const rows = db.prepare("SELECT * FROM links ORDER BY id").all() as unknown as LinkRow[];
  const person = peopleById(db, rows.map((l) => l.changed_by));
  return rows.map((l) => ({
    id: l.id,
    categoryId: l.category_id,
    name: l.name,
    url: l.url,
    purpose: l.purpose,
    alsoCalled: l.also_called,
    onlyHere: l.only_here === 1,
    articleId: l.article_id,
    changed: l.changed_at === null ? null : { by: person(l.changed_by), at: l.changed_at },
  }));
}

export function registerLinks(server: FastifyInstance, { ctx: { db } }: Platform) {
  const overview = (): Links => ({ categories: mainCategories(db), links: allLinks(db) });
  const linkOf = (req: FastifyRequest<IdParam>) => {
    const link = allLinks(db).find((l) => l.id === Number(req.params.id));
    if (!link) throw new HttpError(404, "not_found");
    req.about = { article: link.articleId, before: { name: link.name, url: link.url } };
    return link;
  };
  /** With the address as a browser reads it, so that the same address is always the same text. */
  const checked = ({ user }: FastifyRequest, link: Fields): Fields => {
    const { categoryId, articleId } = link;
    const url = safeHref(link.url);
    if (!url || !/^https?:/.test(url)) throw new HttpError(400, "address_invalid");
    if (!isMainCategory(db, categoryId)) throw new HttpError(400, "category_unknown");
    if (articleId !== null && !(mayReadArticle(user, { id: articleId }) && db.prepare("SELECT 1 FROM articles WHERE id = ? AND kind IS NOT NULL").get(articleId))) throw new HttpError(400, "article_unknown");
    return { ...link, url };
  };

  server.get("/api/links", async () => overview());

  server.post("/api/links", async (req, reply) => {
    const link = checked(req, { ...EMPTY, ...newLink.parse(req.body) });
    req.about = { article: link.articleId };
    if (!db.prepare("SELECT 1 FROM links WHERE name = ? AND url = ?").get(link.name, link.url)) {
      db.prepare("INSERT INTO links (category_id, article_id, name, url, purpose, also_called, only_here) VALUES (?, ?, ?, ?, ?, ?, ?)").run(...columns(link));
      reply.status(201);
    }
    return overview();
  });

  server.put<IdParam>("/api/links/:id", async (req) => {
    const given = fields.partial().parse(req.body);
    const before = linkOf(req);
    const link = checked(req, { ...before, ...given });
    // Without a difference nobody changed it, and colleagues do not get to read that somebody did.
    if (JSON.stringify(columns(link)) !== JSON.stringify(columns(before)))
      db.prepare("UPDATE links SET category_id = ?, article_id = ?, name = ?, url = ?, purpose = ?, also_called = ?, only_here = ?, changed_by = ?, changed_at = ? WHERE id = ?").run(
        ...columns(link),
        req.user!.id,
        new Date().toISOString(),
        before.id,
      );
    return overview();
  });

  server.delete<IdParam>("/api/links/:id", async (req) => {
    const { id } = linkOf(req);
    requireRole(req, "admin");
    db.prepare("DELETE FROM links WHERE id = ?").run(id);
    return overview();
  });
}

import { HttpError, isStaff, requireStaff, type Db, type Platform, type SessionUser } from "@rond/platform";
import type { FastifyInstance } from "fastify";
import type { Kind } from "../../shared/handbook/contract.js";

declare module "fastify" {
  interface FastifyRequest {
    /** For the line in the log. `before`: how a link was, because that cannot be put back. */
    about?: { article?: number | null; before?: { name: string; url: string } };
  }
}

export type Reader = SessionUser | undefined;
export interface VersionRow {
  id: number;
  article_id: number;
  author_id: number | null;
  created_at: string;
  kind: Kind;
  title: string;
  also_called: string;
  doc: string;
}

/** Who may read an article. The only place that decides it: every answer with something of an article in it asks this. */
export const mayReadArticle = (user: Reader, _article: { id: number }) => isStaff(user);

/** What everybody sees of an article: the version with the highest number. Undefined when it is still to write. */
export function newestVersion(db: Db, user: Reader, articleId: number) {
  if (!db.prepare("SELECT 1 FROM articles WHERE id = ?").get(articleId) || !mayReadArticle(user, { id: articleId })) throw new HttpError(404, "not_found");
  return db.prepare("SELECT * FROM article_versions WHERE article_id = ? ORDER BY id DESC LIMIT 1").get(articleId) as VersionRow | undefined;
}
/** The same for all that needs a text: a title that is still to write has none. */
export function published(db: Db, user: Reader, articleId: number) {
  const version = newestVersion(db, user, articleId);
  if (!version) throw new HttpError(404, "not_found");
  return version;
}

/** For all routes of the handbook and the links: staff only. Everybody there may change everything, so the log says who did what. */
export function guardHandbook(scope: FastifyInstance, { ctx: { log } }: Platform) {
  // Before anything is read, and again when all of it is in: meanwhile somebody can have lost their role.
  scope.addHook("onRequest", async (req) => requireStaff(req));
  scope.addHook("preHandler", async (req) => requireStaff(req));
  // Before the answer goes out. Whoever does not wait for it did change something all the same.
  scope.addHook("onSend", async (req, reply) => {
    if (req.method === "GET" || req.method === "HEAD") return;
    log.info({ user: req.user?.id, method: req.method, path: req.url.split("?")[0], status: reply.statusCode, ...req.about }, "a change in the handbook or the links");
  });
}

import { HttpError, requireRole, type Db, type Platform } from "@rond/platform";
import type { FastifyInstance, FastifyRequest } from "fastify";
import * as z from "zod";
import type { Version, Written } from "../../shared/handbook/contract.js";
import type { Doc } from "../../shared/handbook/format.js";
import { fold } from "../../shared/handbook/search.js";
import { searchText, stepsOf } from "../../shared/handbook/text.js";
import { rowId } from "../input.js";
import { peopleById } from "../people.js";
import { newestVersion, published, type VersionRow } from "./access.js";
import { emptyLog, showArticle } from "./articles.js";
import type { Pictures } from "./pictures.js";

type IdParam = { Params: { id: string } };
/** The columns that a version and a draft have in common. */
export type WrittenRow = Pick<VersionRow, "kind" | "title" | "also_called" | "doc">;

export const written = ({ kind, title, also_called, doc }: WrittenRow): Written => ({ kind, title, alsoCalled: also_called, doc: JSON.parse(doc) as Doc });
/** The same text is always the same JSON: the check writes it. */
export const isSame = (a: WrittenRow, b: WrittenRow) => a.kind === b.kind && a.title === b.title && a.also_called === b.also_called && a.doc === b.doc;

/** Puts a version on top. Call it in a transaction. `draftId`: the draft that it comes from. */
export function addVersion(db: Db, pictures: Pictures, articleId: number, authorId: number, { kind, title, also_called, doc: json }: WrittenRow, draftId: number | null) {
  const doc = JSON.parse(json) as Doc;
  const at = new Date().toISOString();
  const isFirst = !db.prepare("SELECT 1 FROM article_versions WHERE article_id = ?").get(articleId);
  const { lastInsertRowid } = db
    .prepare("INSERT INTO article_versions (article_id, author_id, created_at, draft_id, kind, title, also_called, doc) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .run(articleId, authorId, at, draftId, kind, title, also_called, json);
  pictures.hold(doc, Number(lastInsertRowid), null);
  db.prepare("UPDATE articles SET kind = ?, title = ?, also_called = ?, steps = ?, search = ? WHERE id = ?").run(kind, title, also_called, kind === "howto" ? stepsOf(doc).length : 0, fold(searchText(doc)), articleId);
  if (isFirst) db.prepare("UPDATE articles SET created_at = ? WHERE id = ?").run(at, articleId);
}

export function registerVersions(server: FastifyInstance, { ctx: { db } }: Platform, pictures: Pictures) {
  /** The version in the address, and the one that everybody sees. */
  const versionOf = (req: FastifyRequest<IdParam>) => {
    const version = db.prepare("SELECT * FROM article_versions WHERE id = ?").get(Number(req.params.id)) as VersionRow | undefined;
    if (!version) throw new HttpError(404, "not_found");
    req.about = { article: version.article_id };
    return { version, newest: published(db, req.user, version.article_id) };
  };

  server.get<IdParam>("/api/handbook/articles/:id/versions", async (req): Promise<Version[]> => {
    const { article_id } = published(db, req.user, Number(req.params.id));
    const rows = db.prepare("SELECT id, author_id, created_at FROM article_versions WHERE article_id = ? ORDER BY id DESC").all(article_id) as Pick<VersionRow, "id" | "author_id" | "created_at">[];
    const person = peopleById(db, rows.map((v) => v.author_id));
    return rows.map((v) => ({ id: v.id, by: person(v.author_id), at: v.created_at }));
  });

  server.get<IdParam>("/api/handbook/versions/:id", async (req): Promise<Version & Written> => {
    const { version } = versionOf(req);
    return { id: version.id, by: peopleById(db, [version.author_id])(version.author_id), at: version.created_at, ...written(version) };
  });

  server.post<IdParam>("/api/handbook/versions/:id/putback", async (req) => {
    const { baseVersionId } = z.object({ baseVersionId: rowId }).parse(req.body);
    const { version, newest } = versionOf(req);
    // The same as what is there: somebody pressed twice, or did not get the answer.
    if (!isSame(version, newest)) {
      if (newest.id !== baseVersionId) throw new HttpError(409, "article_changed");
      db.transaction(() => addVersion(db, pictures, version.article_id, req.user!.id, version, null));
    }
    return showArticle(db, req.user!, version.article_id);
  });

  server.delete<IdParam>("/api/handbook/versions/:id/earlier", async (req) => {
    const { version } = versionOf(req);
    requireRole(req, "admin");
    const had = pictures.held("version_id IN (SELECT id FROM article_versions WHERE article_id = ? AND id < ?)", version.article_id, version.id);
    db.prepare("DELETE FROM article_versions WHERE article_id = ? AND id < ?").run(version.article_id, version.id);
    pictures.release(had);
    emptyLog(db);
    return { ok: true };
  });
}

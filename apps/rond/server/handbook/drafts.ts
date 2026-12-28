import { HttpError, line, type Platform } from "@rond/platform";
import type { FastifyInstance, FastifyRequest } from "fastify";
import * as z from "zod";
import type { Draft } from "../../shared/handbook/contract.js";
import { Refused, readDoc, type Doc } from "../../shared/handbook/format.js";
import { fold } from "../../shared/handbook/search.js";
import { tidy } from "../../shared/handbook/text.js";
import { rowId } from "../input.js";
import { newestVersion } from "./access.js";
import { aWhileAgo, emptyLog, showArticle, toWrite } from "./articles.js";
import type { Pictures } from "./pictures.js";
import { addVersion, isSame, written, type WrittenRow } from "./versions.js";

type IdParam = { Params: { id: string } };
interface DraftRow extends WrittenRow {
  id: number;
  article_id: number | null;
  base_version_id: number | null;
  category_id: number | null;
  saved_at: string;
}

/** What the check of a text refuses is an ordinary 400, with the place where it stands. */
const doc = z.unknown().transform((value, ctx) => {
  try {
    return readDoc(value);
  } catch (err) {
    if (!(err instanceof Refused)) throw err;
    ctx.addIssue({ code: "custom", message: err.why, path: err.where.split(".").filter(Boolean) });
    return z.NEVER;
  }
});
const fields = { baseVersionId: rowId.nullable(), categoryId: rowId.nullable(), kind: z.enum(["explanation", "howto"]), title: line(0, 120), alsoCalled: line(0, 200), doc };
const newDraft = z.object({ articleId: rowId.nullable(), ...fields });
const change = z.object(fields).partial().extend({ savedAt: z.string() });

/** An article can be larger than anything else that somebody writes. */
const LARGE = { bodyLimit: 1024 * 1024 };
/** What is gone meanwhile counts as nothing picked. That is no reason to refuse what somebody typed. */
const BASE = "(SELECT id FROM article_versions WHERE id = ? AND article_id = ?)";
const CATEGORY = "(SELECT id FROM handbook_categories WHERE id = ?)";

const show = (d: DraftRow): Draft => ({ id: d.id, articleId: d.article_id, categoryId: d.category_id, baseVersionId: d.base_version_id, savedAt: d.saved_at, ...written(d) });

/** A draft is only for who writes it. To everybody else it does not exist. */
export function registerDrafts(server: FastifyInstance, { ctx: { db } }: Platform, pictures: Pictures) {
  const find = (id: number, userId: number) => db.prepare("SELECT * FROM article_drafts WHERE id = ? AND user_id = ?").get(id, userId) as DraftRow | undefined;
  const draftOf = (req: FastifyRequest<IdParam>) => {
    const draft = find(Number(req.params.id), req.user!.id);
    if (!draft) throw new HttpError(404, "not_found");
    req.about = { article: draft.article_id };
    return draft;
  };

  server.post("/api/handbook/drafts", LARGE, async (req, reply) => {
    const d = newDraft.parse(req.body);
    const me = req.user!;
    req.about = { article: d.articleId };
    if (d.articleId !== null) newestVersion(db, me, d.articleId); // 404 when it is gone
    const text = [d.kind, d.title, d.alsoCalled, JSON.stringify(d.doc)];
    // One draft for an article. And the same new article again: the first answer got lost.
    const there = (
      d.articleId !== null
        ? db.prepare("SELECT * FROM article_drafts WHERE user_id = ? AND article_id = ?").get(me.id, d.articleId)
        : db
            .prepare(`SELECT * FROM article_drafts WHERE user_id = ? AND article_id IS NULL AND saved_at > ? AND category_id IS ${CATEGORY} AND kind = ? AND title = ? AND also_called = ? AND doc = ?`)
            .get(me.id, aWhileAgo(), d.categoryId, ...text)
    ) as DraftRow | undefined;
    if (there) return show(there);
    pictures.accept(d.doc, me);
    const id = db.transaction(() => {
      const { lastInsertRowid } = db
        .prepare(`INSERT INTO article_drafts (user_id, article_id, saved_at, base_version_id, category_id, kind, title, also_called, doc) VALUES (?, ?, ?, ${BASE}, ${CATEGORY}, ?, ?, ?, ?)`)
        .run(me.id, d.articleId, new Date().toISOString(), d.baseVersionId, d.articleId, d.categoryId, ...text);
      pictures.hold(d.doc, null, Number(lastInsertRowid));
      return Number(lastInsertRowid);
    });
    reply.status(201);
    return show(find(id, me.id)!);
  });

  server.get<IdParam>("/api/handbook/drafts/:id", async (req) => show(draftOf(req)));

  server.put<IdParam>("/api/handbook/drafts/:id", LARGE, async (req) => {
    const { savedAt, ...sent } = change.parse(req.body);
    const draft = draftOf(req);
    if (draft.saved_at !== savedAt) throw new HttpError(409, "draft_changed");
    if (sent.doc) pictures.accept(sent.doc, req.user!);
    const d = { ...show(draft), ...sent };
    // Always later than the time before: that tells two saves in one millisecond apart.
    const now = new Date(Math.max(Date.now(), Date.parse(savedAt) + 1)).toISOString();
    db.transaction(() => {
      db.prepare(`UPDATE article_drafts SET saved_at = ?, base_version_id = ${BASE}, category_id = ${CATEGORY}, kind = ?, title = ?, also_called = ?, doc = ? WHERE id = ?`).run(
        now,
        d.baseVersionId,
        d.articleId,
        d.categoryId,
        d.kind,
        d.title,
        d.alsoCalled,
        JSON.stringify(d.doc),
        d.id,
      );
      pictures.hold(d.doc, null, d.id);
    });
    return { savedAt: now };
  });

  server.delete<IdParam>("/api/handbook/drafts/:id", async (req) => {
    const { id } = draftOf(req);
    const had = pictures.held("draft_id = ?", id);
    db.prepare("DELETE FROM article_drafts WHERE id = ?").run(id);
    pictures.release(had);
    emptyLog(db); // what somebody throws away can be a password
    return { ok: true };
  });

  server.post<IdParam>("/api/handbook/drafts/:id/publish", async (req) => {
    const { savedAt } = z.object({ savedAt: z.string() }).parse(req.body);
    const me = req.user!;
    const id = Number(req.params.id);
    const had = pictures.held("draft_id = ?", id);
    const articleId = db.transaction(() => {
      const draft = find(id, me.id);
      if (!draft) {
        // The same call again: it was published, and the answer got lost.
        const version = db.prepare("SELECT article_id FROM article_versions WHERE draft_id = ? AND author_id = ?").get(id, me.id) as { article_id: number } | undefined;
        if (!version) throw new HttpError(404, "not_found");
        return version.article_id;
      }
      req.about = { article: draft.article_id };
      if (draft.saved_at !== savedAt) throw new HttpError(409, "draft_changed");
      const newest = draft.article_id === null ? undefined : newestVersion(db, me, draft.article_id);
      const doc = tidy(JSON.parse(draft.doc) as Doc);
      if (!draft.title) throw new HttpError(400, "article_title_required");
      if (!newest && draft.category_id === null) throw new HttpError(400, "category_unknown");
      if (!doc.content.length) throw new HttpError(400, "article_empty");
      if (newest && newest.id !== draft.base_version_id) throw new HttpError(409, "article_changed");
      const articleId =
        draft.article_id ??
        // The number of a title that somebody missed, so that the links to it work.
        toWrite(db, me).find((a) => fold(a.title) === fold(draft.title))?.id ??
        Number(db.prepare("INSERT INTO articles (title, created_by, created_at) VALUES (?, ?, '')").run(draft.title, me.id).lastInsertRowid);
      // The category is that of the article, not of a version. Nothing picked: it stays where a colleague put it.
      if (draft.category_id !== null) db.prepare("UPDATE articles SET category_id = ?, kind = ? WHERE id = ?").run(draft.category_id, draft.kind, articleId);
      const text = { ...draft, doc: JSON.stringify(doc) };
      if (!newest || !isSame(text, newest)) addVersion(db, pictures, articleId, me.id, text, id);
      db.prepare("DELETE FROM article_drafts WHERE id = ?").run(id);
      return articleId;
    });
    pictures.release(had);
    req.about = { article: articleId };
    return showArticle(db, me, articleId);
  });
}

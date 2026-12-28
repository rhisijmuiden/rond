import { isStaff, type Db, type SessionUser } from "@rond/platform";
import * as z from "zod";
import type { Doc } from "../../shared/handbook/format.js";
import { imagesOf } from "../../shared/handbook/text.js";
import { IN_PROPOSAL, type AttachmentStore } from "../attachments.js";
import { mayReadArticle } from "./access.js";

/** For who may read an article that has it in one of its versions, and for who has it in a draft. */
export function mayReadPicture(db: Db, id: string, user: SessionUser): boolean {
  if (!isStaff(user)) return false;
  if (db.prepare("SELECT 1 FROM article_pictures JOIN article_drafts d ON d.id = draft_id WHERE attachment_id = ? AND d.user_id = ?").get(id, user.id)) return true;
  const articles = db.prepare("SELECT DISTINCT v.article_id AS id FROM article_pictures JOIN article_versions v ON v.id = version_id WHERE attachment_id = ?").all(id) as { id: number }[];
  return articles.some((article) => mayReadArticle(user, article));
}

/** Which version and which draft needs which picture. The pictures themselves are ordinary uploads. */
export class Pictures {
  constructor(private db: Db, private attachments: AttachmentStore) {}

  /** Before a text is saved. A picture of a ticket never gets in: the reporter did not send it for that. One of an idea or a plan goes when that goes. */
  accept(doc: Doc, user: SessionUser) {
    const find = this.db.prepare(`SELECT uploader_id FROM attachments WHERE id = ? AND type LIKE 'image/%' AND ticket_id IS NULL AND NOT ${IN_PROPOSAL}`);
    const seen = new Set<string>();
    for (const { id, where } of imagesOf(doc)) {
      if (seen.has(id)) continue;
      seen.add(id);
      const row = find.get(id) as { uploader_id: number | null } | undefined;
      if (row && (row.uploader_id === user.id || mayReadPicture(this.db, id, user))) continue;
      // In the shape of what the check of a text says, so that the page can go to the picture.
      throw new z.ZodError([{ code: "custom", message: "attachment_unknown", path: ["doc", ...where], input: undefined }]);
    }
  }

  /** From now on this version or this draft has the pictures of the text. */
  hold(doc: Doc, versionId: number | null, draftId: number | null) {
    for (const { id } of imagesOf(doc)) this.db.prepare("INSERT OR IGNORE INTO article_pictures (attachment_id, version_id, draft_id) VALUES (?, ?, ?)").run(id, versionId, draftId);
  }

  /** What a draft or some versions have. Ask it before those go. */
  held(where: string, ...ids: number[]) {
    return (this.db.prepare(`SELECT DISTINCT attachment_id AS id FROM article_pictures WHERE ${where}`).all(...ids) as { id: string }[]).map((p) => p.id);
  }

  /** After those are gone: deletes the pictures that no other version and no other draft has. */
  release(ids: string[]) {
    this.attachments.drop(ids.filter((id) => !this.db.prepare("SELECT 1 FROM article_pictures WHERE attachment_id = ?").get(id)));
  }
}

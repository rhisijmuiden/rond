import { HttpError, line, type Db, type Platform } from "@rond/platform";
import type { FastifyInstance } from "fastify";
import * as z from "zod";
import type { HandbookCategory, Name } from "../../shared/handbook/contract.js";
import { rowIds } from "../input.js";

type IdParam = { Params: { id: string } };

const part = line(0, 60).default("");
/** One language is enough, the other one gets the same text. */
const nameSchema = z.object({ en: part, nl: part });

/** In their order. */
export function mainCategories(db: Db): HandbookCategory[] {
  const rows = db.prepare("SELECT id, name_en, name_nl FROM handbook_categories ORDER BY position, id").all() as { id: number; name_en: string; name_nl: string }[];
  return rows.map((c) => ({ id: c.id, name: { en: c.name_en, nl: c.name_nl } }));
}

export const isMainCategory = (db: Db, id: number) => !!db.prepare("SELECT 1 FROM handbook_categories WHERE id = ?").get(id);

/** For administrators only: the platform guards everything under /api/settings. */
export function registerMainCategories(server: FastifyInstance, { ctx: { db } }: Platform) {
  const overview = () => ({ categories: mainCategories(db) });

  const completeName = ({ en, nl }: Name, exceptId = 0): Name => {
    const name = { en: en || nl, nl: nl || en };
    if (!name.en) throw new HttpError(400, "category_name_required");
    if (db.prepare("SELECT 1 FROM handbook_categories WHERE id != ? AND (name_en = ? OR name_nl = ?)").get(exceptId, name.en, name.nl)) throw new HttpError(409, "main_category_name_taken");
    return name;
  };
  const mustExist = (id: number) => {
    if (!isMainCategory(db, id)) throw new HttpError(404, "not_found");
  };

  /** All of them, or none when one is wrong. */
  server.post("/api/settings/handbook/categories", async (req) => {
    const { names } = z.object({ names: z.array(nameSchema).min(1).max(20) }).parse(req.body);
    return db.transaction(() => {
      for (const given of names) {
        const name = completeName(given);
        db.prepare("INSERT INTO handbook_categories (name_en, name_nl, position) SELECT ?, ?, COALESCE(MAX(position), 0) + 1 FROM handbook_categories").run(name.en, name.nl);
      }
      return overview();
    });
  });

  server.put("/api/settings/handbook/categories/order", async (req) => {
    const known = mainCategories(db).map((c) => c.id);
    const everyIdOnce = (ids: number[]) => ids.length === known.length && known.every((id) => ids.includes(id));
    const { ids } = z.object({ ids: rowIds.refine(everyIdOnce, "every_id_once") }).parse(req.body);
    return db.transaction(() => {
      ids.forEach((id, i) => db.prepare("UPDATE handbook_categories SET position = ? WHERE id = ?").run(i + 1, id));
      return overview();
    });
  });

  server.put<IdParam>("/api/settings/handbook/categories/:id", async (req) => {
    const id = Number(req.params.id);
    mustExist(id);
    const name = completeName(z.object({ name: nameSchema }).parse(req.body).name, id);
    db.prepare("UPDATE handbook_categories SET name_en = ?, name_nl = ? WHERE id = ?").run(name.en, name.nl, id);
    return overview();
  });

  server.delete<IdParam>("/api/settings/handbook/categories/:id", async (req) => {
    const id = Number(req.params.id);
    mustExist(id);
    const used = db.prepare("SELECT 1 WHERE EXISTS (SELECT 1 FROM articles WHERE category_id = :id) OR EXISTS (SELECT 1 FROM links WHERE category_id = :id)").get({ id });
    if (used) throw new HttpError(409, "main_category_in_use");
    db.prepare("DELETE FROM handbook_categories WHERE id = ?").run(id);
    return overview();
  });
}

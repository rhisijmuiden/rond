import { HttpError, line, type Platform } from "@rond/platform";
import type { FastifyInstance } from "fastify";
import * as z from "zod";
import { rowIds } from "./input.js";
import type { Mailbox } from "./mailbox/state.js";
import { goesTo, staff, staffIds } from "./people.js";

/** A name in both languages. */
export interface Name {
  en: string;
  nl: string;
}

interface Category {
  id: number;
  name_en: string;
  name_nl: string;
  archived: number;
}
type IdParam = { Params: { id: string } };

const part = line(0, 60).default("");
/** One language is enough, the other one gets the same text. */
const nameSchema = z.object({ en: part, nl: part });

export function registerCategories(server: FastifyInstance, { ctx: { db } }: Platform, mailbox: Mailbox) {
  const all = () => db.prepare("SELECT id, name_en, name_nl, archived FROM categories ORDER BY position, id").all() as unknown as Category[];
  const nameOf = (c: Category): Name => ({ en: c.name_en, nl: c.name_nl });

  server.get("/api/categories", async (req) => {
    const people = goesTo(db, [req.user!.id]);
    const open = all().filter((c) => !c.archived);
    return { categories: open.map((c) => ({ id: c.id, name: nameOf(c), goesTo: people(c.id) })), mailbox: mailbox.state === "ok" ? mailbox.address : null };
  });

  // From here on for administrators only: the platform guards everything under /api/settings.

  const overview = () => {
    const members = db.prepare("SELECT category_id, user_id FROM category_fixers").all() as { category_id: number; user_id: number }[];
    const tickets = db.prepare("SELECT category_id, COUNT(*) AS n FROM tickets GROUP BY category_id").all() as { category_id: number; n: number }[];
    return {
      categories: all().map((c) => ({
        id: c.id,
        name: nameOf(c),
        fixerIds: members.filter((m) => m.category_id === c.id).map((m) => m.user_id),
        archived: c.archived === 1,
        tickets: tickets.find((t) => t.category_id === c.id)?.n ?? 0,
      })),
      staff: staff(db).map(({ id, name, reachable }) => ({ id, name, reachable })),
    };
  };

  const completeName = ({ en, nl }: Name, exceptId = 0): Name => {
    const name = { en: en || nl, nl: nl || en };
    if (!name.en) throw new HttpError(400, "category_name_required");
    if (db.prepare("SELECT 1 FROM categories WHERE id != ? AND (name_en = ? OR name_nl = ?)").get(exceptId, name.en, name.nl)) throw new HttpError(409, "category_name_taken");
    return name;
  };
  const setFixers = (categoryId: number, userIds: number[]) => {
    const known = staffIds(db);
    if (!userIds.every((id) => known.has(id))) throw new HttpError(400, "not_staff");
    db.prepare("DELETE FROM category_fixers WHERE category_id = ?").run(categoryId);
    for (const id of new Set(userIds)) db.prepare("INSERT INTO category_fixers (category_id, user_id) VALUES (?, ?)").run(categoryId, id);
  };
  const mustExist = (id: number) => {
    if (!db.prepare("SELECT 1 FROM categories WHERE id = ?").get(id)) throw new HttpError(404, "not_found");
  };
  /** Without a category nobody can report anything, and what comes in by mail goes in the one that was picked for that. */
  const mayGo = (id: number) => {
    if (!db.prepare("SELECT 1 FROM categories WHERE archived = 0 AND id != ?").get(id)) throw new HttpError(409, "last_category");
    if (mailbox.choice.categoryId === id) throw new HttpError(409, "category_for_mail");
  };

  server.get("/api/settings/categories", async () => overview());

  server.post("/api/settings/categories", async (req) => {
    const b = z.object({ name: nameSchema, fixerIds: rowIds }).parse(req.body);
    return db.transaction(() => {
      const name = completeName(b.name);
      const { lastInsertRowid } = db
        .prepare("INSERT INTO categories (name_en, name_nl, position) SELECT ?, ?, COALESCE(MAX(position), 0) + 1 FROM categories")
        .run(name.en, name.nl);
      setFixers(Number(lastInsertRowid), b.fixerIds);
      return overview();
    });
  });

  server.put("/api/settings/categories/order", async (req) => {
    const known = all().map((c) => c.id);
    const everyIdOnce = (ids: number[]) => ids.length === known.length && known.every((id) => ids.includes(id));
    const { ids } = z.object({ ids: rowIds.refine(everyIdOnce, "every_id_once") }).parse(req.body);
    return db.transaction(() => {
      ids.forEach((id, i) => db.prepare("UPDATE categories SET position = ? WHERE id = ?").run(i + 1, id));
      return overview();
    });
  });

  server.put<IdParam>("/api/settings/categories/:id", async (req) => {
    const id = Number(req.params.id);
    return db.transaction(() => {
      mustExist(id);
      const b = z.object({ name: nameSchema, fixerIds: rowIds, archived: z.boolean() }).partial().parse(req.body);
      if (b.name) {
        const name = completeName(b.name, id);
        db.prepare("UPDATE categories SET name_en = ?, name_nl = ? WHERE id = ?").run(name.en, name.nl, id);
      }
      if (b.archived) mayGo(id);
      if (b.archived !== undefined) db.prepare("UPDATE categories SET archived = ? WHERE id = ?").run(Number(b.archived), id);
      if (b.fixerIds) setFixers(id, b.fixerIds);
      return overview();
    });
  });

  server.delete<IdParam>("/api/settings/categories/:id", async (req) => {
    const id = Number(req.params.id);
    return db.transaction(() => {
      mustExist(id);
      // Also when a ticket only passed through it: the history of that ticket still shows its name.
      const used = db
        .prepare("SELECT 1 WHERE EXISTS (SELECT 1 FROM tickets WHERE category_id = :id) OR EXISTS (SELECT 1 FROM ticket_messages WHERE event ->> 'categoryId' = :id)")
        .get({ id });
      if (used) throw new HttpError(409, "category_in_use");
      mayGo(id);
      db.prepare("DELETE FROM categories WHERE id = ?").run(id);
      return overview();
    });
  });
}

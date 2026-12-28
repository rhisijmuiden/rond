import { HttpError, isStaff, line, requireRole, requireStaff, type Platform, type SessionUser } from "@rond/platform";
import type { FastifyInstance } from "fastify";
import * as z from "zod";
import { ICONS, MAX, type Icon, type Software } from "../../shared/software/contract.js";
import { rowId, webAddress } from "../input.js";
import { goesTo } from "../people.js";

type IdParam = { Params: { id: string } };
interface Row {
  id: number;
  name: string;
  about: string;
  icon: Icon;
  url: string;
  archived: number;
  category_id: number | null;
}

const fields = z.strictObject({
  name: line(2, MAX.name),
  about: line(0, MAX.about),
  icon: z.enum(ICONS),
  /** What is wrong with it is said in words of its own: address_invalid. */
  url: z.string().transform((url) => url.trim()),
  categoryId: rowId.nullable(),
});
type Fields = z.infer<typeof fields>;

/** The list of what the team looks after. Everybody reads it, staff keeps it. */
export function registerSoftware(server: FastifyInstance, { ctx: { db } }: Platform) {
  const overview = (me: SessionUser): { software: Software[] } => {
    const rows = db.prepare("SELECT * FROM software WHERE archived = 0 OR ? ORDER BY archived, name COLLATE NOCASE, id").all(Number(isStaff(me))) as unknown as Row[];
    const count = (sql: string) => {
      const found = new Map((db.prepare(sql).all() as { id: number; n: number }[]).map((r) => [r.id, r.n]));
      return (id: number) => found.get(id) ?? 0;
    };
    // The "+" keeps SQLite with the index of what is open, instead of going through every report there ever was.
    const bugs = count("SELECT software_id AS id, COUNT(*) AS n FROM tickets WHERE closed_at IS NULL AND +software_id IS NOT NULL GROUP BY +software_id");
    const ideas = count("SELECT software_id AS id, COUNT(*) AS n FROM proposals WHERE state = 'open' AND kind = 'idea' AND +software_id IS NOT NULL GROUP BY +software_id");
    const open = new Set((db.prepare("SELECT id FROM categories WHERE archived = 0").all() as { id: number }[]).map((c) => c.id));
    const people = goesTo(db, [me.id]); // as in the list of categories: your own report goes to somebody else
    return {
      software: rows.map((r) => {
        const categoryId = r.category_id !== null && open.has(r.category_id) ? r.category_id : null;
        return {
          id: r.id,
          name: r.name,
          about: r.about,
          icon: r.icon,
          url: r.url,
          archived: r.archived === 1,
          categoryId,
          goesTo: categoryId === null ? [] : people(categoryId),
          bugs: bugs(r.id),
          ideas: ideas(r.id),
        };
      }),
    };
  };

  /** What can only be told by looking further than the field itself. */
  const checked = <T extends Partial<Fields>>(given: T, exceptId = 0): T => {
    const url = given.url && webAddress(given.url);
    if (url && url.length > MAX.url) throw new HttpError(400, "address_invalid");
    if (given.name !== undefined && db.prepare("SELECT 1 FROM software WHERE name = ? AND id != ?").get(given.name, exceptId)) throw new HttpError(409, "software_name_taken");
    if (given.categoryId != null && !db.prepare("SELECT 1 FROM categories WHERE id = ? AND archived = 0").get(given.categoryId)) throw new HttpError(400, "category_unknown");
    return url === undefined ? given : { ...given, url };
  };
  const find = (id: number) => {
    const row = db.prepare("SELECT * FROM software WHERE id = ?").get(id) as Row | undefined;
    if (!row) throw new HttpError(404, "not_found");
    return row;
  };

  server.get("/api/software", async (req) => overview(req.user!));

  server.post("/api/software", async (req, reply) => {
    requireStaff(req);
    const given = fields.parse(req.body);
    return db.transaction(() => {
      const s = checked(given);
      db.prepare("INSERT INTO software (name, about, icon, url, category_id) VALUES (?, ?, ?, ?, ?)").run(s.name, s.about, s.icon, s.url, s.categoryId);
      reply.status(201);
      return overview(req.user!);
    });
  });

  server.patch<IdParam>("/api/software/:id", async (req) => {
    requireStaff(req);
    return db.transaction(() => {
      const row = find(Number(req.params.id));
      const given = checked(fields.extend({ archived: z.boolean() }).partial().parse(req.body), row.id);
      const { name = row.name, about = row.about, icon = row.icon, url = row.url, categoryId = row.category_id, archived = row.archived === 1 } = given;
      db.prepare("UPDATE software SET name = ?, about = ?, icon = ?, url = ?, category_id = ?, archived = ? WHERE id = ?").run(name, about, icon, url, categoryId, Number(archived), row.id);
      return overview(req.user!);
    });
  });

  server.delete<IdParam>("/api/software/:id", async (req) => {
    requireRole(req, "admin");
    return db.transaction(() => {
      db.prepare("DELETE FROM software WHERE id = ?").run(find(Number(req.params.id)).id);
      return overview(req.user!);
    });
  });
}

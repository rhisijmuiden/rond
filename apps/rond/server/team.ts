import { HttpError, requireStaff, type Platform } from "@rond/platform";
import type { FastifyInstance } from "fastify";
import * as z from "zod";
import { rowIds } from "./input.js";
import { staff, wantsMailAboutNew } from "./people.js";

/** Who works here, what they are good at and how much they have to do. */
export function registerTeam(server: FastifyInstance, { ctx: { db }, mail }: Platform) {
  const counts = (sql: string) => new Map((db.prepare(sql).all() as { id: number; n: number }[]).map((r) => [r.id, r.n]));

  const overview = (myId: number) => {
    const assigned = counts("SELECT assignee_id AS id, COUNT(*) AS n FROM tickets WHERE closed_at IS NULL AND assignee_id IS NOT NULL GROUP BY assignee_id");
    // CROSS JOIN keeps this order: from the open tickets to their helpers, not past the helpers of everything ever closed.
    const helping = counts("SELECT h.user_id AS id, COUNT(*) AS n FROM tickets t CROSS JOIN ticket_helpers h ON h.ticket_id = t.id WHERE t.closed_at IS NULL GROUP BY h.user_id");
    const skills = db
      .prepare("SELECT f.user_id, f.category_id FROM category_fixers f JOIN categories c ON c.id = f.category_id WHERE c.archived = 0 ORDER BY c.position, c.id")
      .all() as { user_id: number; category_id: number }[];
    const people = staff(db).map((p) => ({
      ...p,
      categoryIds: skills.filter((s) => s.user_id === p.id).map((s) => s.category_id),
      assigned: assigned.get(p.id) ?? 0,
      helping: helping.get(p.id) ?? 0,
    }));
    return {
      // Who has no mail address is not given anything, so the others only see them when they have something already.
      people: people.filter((p) => p.reachable || p.id === myId || p.categoryIds.length + p.assigned + p.helping > 0),
      me: { mailNew: wantsMailAboutNew(db, myId) },
      mailEnabled: mail.isEnabled,
    };
  };

  server.get("/api/team", async (req) => {
    requireStaff(req);
    return overview(req.user!.id);
  });

  server.put("/api/team/me", async (req) => {
    requireStaff(req);
    const me = req.user!.id;
    const { categoryIds, mailNew } = z.object({ categoryIds: rowIds.optional(), mailNew: z.boolean().optional() }).parse(req.body);
    return db.transaction(() => {
      if (categoryIds) {
        // Archived categories are not on this page, so what somebody had there stays.
        db.prepare("DELETE FROM category_fixers WHERE user_id = ? AND category_id IN (SELECT id FROM categories WHERE archived = 0)").run(me);
        for (const id of new Set(categoryIds)) {
          const { changes } = db.prepare("INSERT INTO category_fixers (category_id, user_id) SELECT id, ? FROM categories WHERE id = ? AND archived = 0").run(me, id);
          if (Number(changes) !== 1) throw new HttpError(400, "category_unknown");
        }
      }
      if (mailNew !== undefined) {
        db.prepare("INSERT INTO person_settings (user_id, mail_new) VALUES (?, ?) ON CONFLICT DO UPDATE SET mail_new = excluded.mail_new").run(me, Number(mailNew));
      }
      return overview(me);
    });
  });
}

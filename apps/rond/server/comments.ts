import { HttpError, type Db } from "@rond/platform";
import { minutesAgo } from "./moments.js";
import { staffIds } from "./people.js";

/** Of somebody without a role, over all projects, ideas and plans. */
const MAX_COMMENTS_PER_HOUR = 60;

/** Before a comment on a project, an idea or a plan goes in. */
export function notTooManyComments(db: Db, byId: number) {
  const { n } = db
    .prepare(
      `SELECT (SELECT COUNT(*) FROM project_comments WHERE author_id = :by AND created_at > :since)
            + (SELECT COUNT(*) FROM proposal_comments WHERE author_id = :by AND created_at > :since) AS n`,
    )
    .get({ by: byId, since: minutesAgo(60) }) as { n: number };
  if (n >= MAX_COMMENTS_PER_HOUR && !staffIds(db).has(byId)) throw new HttpError(429, "too_many_messages");
}

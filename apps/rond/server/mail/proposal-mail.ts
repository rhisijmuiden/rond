import type { Db } from "@rond/platform";
import type { Decision, ProposalKind } from "../../shared/software/contract.js";
import { fillIn, laterMail, readerOf, type LaterMail } from "./later.js";
import en from "./texts/proposal/en.json";
import nl from "./texts/proposal/nl.json";

const TEXTS = { en, nl };

/**
 * What was decided about the idea or the plan of this person, or null when there is nothing to tell any more: it is open
 * again, or they decided themselves. Of a hidden project it tells no name, whoever reads it: every mail stays in the sent
 * items of the shared mailbox. Nor that there is one.
 */
export function renderProposalMail(db: Db, ids: { userId: number; proposalId: number }, publicUrl: string | null): LaterMail | null {
  const reader = readerOf(db, ids.userId);
  const proposal = db
    .prepare(
      `SELECT p.kind, p.title, p.state, p.author_id AS authorId, p.decided_at AS decidedAt, p.decided_by AS decidedBy, p.answer, j.name AS project
         FROM proposals p LEFT JOIN projects j ON j.id = p.project_id AND j.hidden = 0 WHERE p.id = ?`,
    )
    .get(ids.proposalId) as { kind: ProposalKind; title: string; state: Decision; authorId: number | null; decidedAt: string; decidedBy: number | null; answer: string; project: string | null } | undefined;
  if (!reader || !proposal || proposal.state === "open" || proposal.authorId !== reader.id || proposal.decidedBy === reader.id) return null;

  const texts = TEXTS[reader.language];
  const { kind, title, state, project, answer } = proposal;
  return laterMail(reader, proposal.decidedAt, publicUrl && `${publicUrl}/say?idea=${ids.proposalId}`, {
    heading: fillIn(texts[kind][state], { title }),
    paragraphs: [project === null ? texts.thanks : fillIn(texts.onBoard, { project }), ...(answer ? [texts.answer] : [])],
    quote: answer || undefined,
    why: texts[kind].why,
  });
}

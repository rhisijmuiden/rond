import { HttpError, hasRole, isStaff, type SessionUser } from "@rond/platform";
import type { ProposalCan, ProposalRow } from "../../shared/software/contract.js";

type Who = Pick<SessionUser, "id" | "roles">;
type State = Pick<ProposalRow, "kind" | "state" | "author">;

/** What somebody can do now with an idea or a plan. Everybody sees them all. */
export function can(user: Who, { kind, state, author }: State): ProposalCan {
  const [lead, admin, open] = [hasRole(user, "lead"), hasRole(user, "admin"), state === "open"];
  const mine = author?.id === user.id;
  return {
    vote: open,
    change: open && (kind === "plan" ? lead || (mine && isStaff(user)) : mine),
    decide: lead,
    remove: admin || (mine && open),
    erase: admin,
  };
}

/** Why somebody cannot do this, or null. */
export function refusal(action: keyof ProposalCan, proposal: State, user: Who): HttpError | null {
  if (can(user, proposal)[action]) return null;
  return can(user, { ...proposal, state: "open" })[action] ? new HttpError(409, "proposal_decided") : new HttpError(403, "forbidden");
}

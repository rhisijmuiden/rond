import { HttpError, hasRole, isStaff, type Role } from "@rond/platform";

export type Status = "new" | "busy" | "waiting" | "done";

/** What the rules need to know of a ticket. */
export interface TicketState {
  status: Status;
  reporterId: number | null;
  assigneeId: number | null;
}
interface Who {
  id: number;
  roles: readonly Role[];
}

/** The keys of `can` in docs/api-contract.md. */
const ACTIONS = ["reply", "note", "take", "release", "assign", "help", "status", "category", "urgent", "close", "reopen", "delete"] as const;
type Action = (typeof ACTIONS)[number];

/** Somebody who may not see a ticket gets the answer of a ticket that does not exist. */
export const maySee = (ticket: TicketState, who: Who) => isStaff(who) || ticket.reporterId === who.id;

/**
 * Why someone who can see the ticket cannot do this now, or null when they can. The only place that decides about it:
 * the screen gets the outcome as `can`, the routes throw it. `ask` is a reply that waits for the reporter.
 */
export function refusal(action: Action | "ask", ticket: TicketState, who: Who): HttpError | null {
  const [staff, lead, admin] = [isStaff(who), hasRole(who, "lead"), hasRole(who, "admin")];
  const allowed: Record<Action | "ask", boolean> = {
    reply: true,
    close: true,
    reopen: true,
    note: staff,
    ask: staff,
    take: staff,
    help: staff,
    status: staff,
    category: staff,
    release: staff && ticket.assigneeId === who.id,
    assign: lead,
    urgent: lead,
    delete: admin,
  };
  if (!allowed[action]) return new HttpError(403, "forbidden");

  const closed = ticket.status === "done";
  if (action === "reopen") return closed ? null : new HttpError(409, "ticket_open");
  if (closed && action !== "reply" && action !== "note" && action !== "delete") return new HttpError(409, "ticket_closed");
  if (action === "take" && ticket.assigneeId !== null) return new HttpError(409, "already_taken");
  if (action === "status" && ticket.assigneeId === null) return new HttpError(409, "no_assignee");
  return null;
}

export const can = (ticket: TicketState, who: Who) => Object.fromEntries(ACTIONS.map((action) => [action, refusal(action, ticket, who) === null])) as Record<Action, boolean>;

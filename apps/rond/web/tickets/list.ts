import type { TicketSummary } from "../contract";

/** The ways to look at the open tickets. "done" is a list of its own. */
export const FILTERS = ["all", "free", "mine", "urgent"] as const;
export type Filter = (typeof FILTERS)[number];

/** Someone has the ticket, or was asked to help. */
export const isOn = (ticket: TicketSummary, userId: number) => ticket.assignee?.id === userId || ticket.helpers.some((h) => h.id === userId);

const MATCHES: Record<Filter, (ticket: TicketSummary, me: number) => boolean> = {
  all: () => true,
  free: (ticket) => !ticket.assignee,
  mine: isOn,
  urgent: (ticket) => ticket.urgent,
};
export const matching = (tickets: TicketSummary[], filter: Filter, me: number) => tickets.filter((ticket) => MATCHES[filter](ticket, me));

/** What is about this piece of software. */
export const isAbout = (ticket: TicketSummary, softwareId: number) => ticket.software?.id === softwareId;

/** The tickets that were not there before. The first time nothing is new. */
export function arrivals(before: ReadonlySet<number> | null, tickets: TicketSummary[]): TicketSummary[] {
  return before ? tickets.filter((ticket) => !before.has(ticket.id)) : [];
}

/** A list that ends with the done tickets: the last ones as they are now, followed by the older ones that were fetched earlier. */
export function joinPages(first: TicketSummary[], older: TicketSummary[]): TicketSummary[] {
  const end = first.at(-1)?.closedAt;
  const known = new Set(first.map((ticket) => ticket.id));
  return end ? [...first, ...older.filter((ticket) => !known.has(ticket.id) && ticket.closedAt! <= end)] : first;
}

import type { Person, TicketSummary } from "../contract";

/**
 * Where everything stands in the picture "All around us". Every ticket is a dot: the angle says who is on it, the
 * distance to the centre how far it is. Pure sums, so it can be tested; Orbit.tsx draws it.
 */
export const PLOT = { width: 440, height: 410, x: 220, y: 205 };
/** From the edge to the centre: new, in progress, waiting for the reporter. */
export const RADIUS = { new: 158, busy: 116, waiting: 76 };
const LABEL_RADIUS = 186;
/** Dots are large when everything fits, and otherwise a little smaller. */
const SIZES = [36, 30];
const GAP = 4;
/** What a name needs, in degrees. */
const MIN_SPAN = 26;
const FULL = 360;

type OpenStatus = keyof typeof RADIUS;

export interface Dot {
  key: string;
  x: number;
  y: number;
  status: OpenStatus;
  urgent: boolean;
  /** One ticket, or the ones that did not fit. */
  tickets: TicketSummary[];
}
export interface Sector {
  key: string;
  /** null: nobody is on these yet. "others": people for whom there was no room. */
  who: Person | null | "others";
  /** Angle where it starts, in degrees. 0 is to the right, -90 is up. */
  from: number;
  span: number;
  label: { x: number; y: number; width: number };
  dots: Dot[];
}
export interface Orbit {
  /** Diameter of a dot. */
  size: number;
  sectors: Sector[];
}

interface Group {
  key: string;
  who: Sector["who"];
  tickets: TicketSummary[];
}

export function pointAt(angle: number, radius: number) {
  const a = (angle * Math.PI) / 180;
  return { x: PLOT.x + radius * Math.cos(a), y: PLOT.y + radius * Math.sin(a) };
}

/** How many degrees a dot takes on its circle. */
const stepOf = (status: OpenStatus, size: number) => (2 * Math.asin((size + GAP) / 2 / RADIUS[status]) * 180) / Math.PI;
const inStatus = (tickets: TicketSummary[], status: OpenStatus) => tickets.filter((ticket) => ticket.status === status);
const statuses = Object.keys(RADIUS) as OpenStatus[];
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

/** One group for every person with a ticket, after the tickets nobody has yet. The least busy share a group when it gets crowded. */
function groupByPerson(tickets: TicketSummary[]): Group[] {
  const free = tickets.filter((ticket) => !ticket.assignee);
  const people = new Map<number, Group>();
  for (const ticket of tickets) {
    if (!ticket.assignee) continue;
    const group = people.get(ticket.assignee.id) ?? { key: `p${ticket.assignee.id}`, who: ticket.assignee, tickets: [] };
    group.tickets.push(ticket);
    people.set(ticket.assignee.id, group);
  }
  const room = Math.floor(FULL / MIN_SPAN) - (free.length > 0 ? 1 : 0);
  let groups = [...people.values()];
  let rest: Group[] = [];
  if (groups.length > room) {
    groups.sort((a, b) => b.tickets.length - a.tickets.length);
    rest = groups.slice(room - 1);
    groups = groups.slice(0, room - 1);
  }
  // By name, so everyone keeps their place when a ticket is added.
  groups.sort((a, b) => (a.who as Person).name.localeCompare((b.who as Person).name));
  if (rest.length > 0) groups.push({ key: "others", who: "others", tickets: rest.flatMap((g) => g.tickets) });
  return free.length > 0 ? [{ key: "free", who: null, tickets: free }, ...groups] : groups;
}

/** Divides the circle: everyone gets what their dots need and an equal part of what is left, or less when it does not fit. */
function divide(needs: number[]): number[] {
  const total = sum(needs);
  if (total <= FULL) return needs.map((need) => need + (FULL - total) / needs.length);
  const share = (FULL - needs.length * MIN_SPAN) / (total - needs.length * MIN_SPAN);
  return needs.map((need) => MIN_SPAN + (need - MIN_SPAN) * share);
}

export function layoutOrbit(tickets: TicketSummary[]): Orbit {
  const groups = groupByPerson(tickets);
  const needsFor = (size: number) => groups.map((g) => Math.max(MIN_SPAN, ...statuses.map((status) => inStatus(g.tickets, status).length * stepOf(status, size))));
  const size = SIZES.find((s) => sum(needsFor(s)) <= FULL) ?? SIZES.at(-1)!;
  const spans = divide(needsFor(size));

  let from = -90 - (spans[0] ?? 0) / 2; // the first one is at the top
  const sectors = groups.map(({ key, who, tickets: own }, i): Sector => {
    const span = spans[i]!;
    const start = from;
    from += span;
    const dots = statuses.flatMap((status) => {
      const all = inStatus(own, status); // urgent first, then oldest first, as the server sends them
      const fits = Math.max(1, Math.floor(span / stepOf(status, size) + 1e-9));
      const single = all.length > fits ? all.slice(0, fits - 1) : all;
      const parts = [...single.map((ticket) => [ticket]), ...(all.length > fits ? [all.slice(fits - 1)] : [])];
      return parts.map((part, j): Dot => {
        const many = part.length > 1;
        return { key: many ? `${key}-${status}` : `t${part[0]!.id}`, ...pointAt(start + (span * (j + 0.5)) / parts.length, RADIUS[status]), status, urgent: part.some((ticket) => ticket.urgent), tickets: part };
      });
    });
    const middle = pointAt(start + span / 2, LABEL_RADIUS);
    return { key, who, from: start, span, label: { ...middle, width: Math.min(120, 2 * (PLOT.x - Math.abs(middle.x - PLOT.x)) + 8) }, dots };
  });
  return { size, sectors };
}

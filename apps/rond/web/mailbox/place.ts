import type { TicketSummary } from "../contract";

/** Whether an address is one of ours, as the server sees it too: with a second @ in it, it is not. */
export const isColleague = (address: string | null, domains: string[]) => !!address && domains.includes(address.slice(address.indexOf("@") + 1).toLowerCase());

type Choice = Pick<TicketSummary, "id" | "title"> & Partial<Pick<TicketSummary, "reporter">>;
interface Search {
  query: string;
  /** Where the mail seems to belong. */
  suggested: Choice | null;
  open: Choice[];
  /** What the server found for these words. */
  done: Choice[];
  /** Whose mail it is. */
  sender: number | null;
  chosen: number | null;
}
/** No list to scroll through: whoever does not see it types another word. */
const MOST = 4;

/** The tickets to pick from, the likely ones first. What was picked stays in sight. */
export function searched({ query, suggested, open, done, sender, chosen }: Search): Choice[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const fits = ({ id, title }: Choice) => words.every((word) => word.replace(/^#/, "") === String(id) || title.toLowerCase().includes(word));
  const theirs = open.filter(({ reporter }) => reporter && reporter.id === sender);
  const all = [...(suggested ? [suggested] : []), ...theirs, ...open, ...done].filter((ticket, i, list) => list.findIndex((t) => t.id === ticket.id) === i);
  const found = [...all.filter(fits), ...done.filter((ticket) => !fits(ticket))];
  const picked = all.find((ticket) => ticket.id === chosen);
  const shown = found.slice(0, MOST);
  return picked && !shown.includes(picked) ? [picked, ...shown] : shown;
}

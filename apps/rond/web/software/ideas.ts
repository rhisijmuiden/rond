import { put, refreshLive } from "@rond/ui";
import type { Proposal, ProposalRow } from "../../shared/software/contract";
import { placed } from "../projects/rows";
import { newShelf, type Step } from "../projects/store";

export const SOFTWARE = "/api/software";

/** The ideas and the plans: one kind of thing, on a shelf next to the projects. */
export const PROPOSALS = newShelf<ProposalRow, Proposal>("proposals", "decided", {
  rowOf: ({ what: _, pictures: __, version: ___, comments, ...row }) => ({ ...row, comments: comments.length }),
  settled: (list, row, which) => placed(list, row, { here: (row.state === "open") === (which === "open"), first: true }),
});
export const proposalUrl = PROPOSALS.one;

export type Vote = "up" | "down" | null;
/** What goes is how it has to be, never "turn it round": sent twice it stays one. */
export function vote(p: ProposalRow, to: Vote): Step<ProposalRow, Proposal> {
  const count = (now: ProposalRow, which: "up" | "down") => now[which] + Number(to === which) - Number(now.mine === which);
  return {
    on: PROPOSALS,
    call: () => put<Proposal>(`${proposalUrl(p.id)}/vote`, { vote: to }),
    how: (all) => all.map((now) => (now.id === p.id ? { ...now, mine: to, up: count(now, "up"), down: count(now, "down") } : now)),
  };
}

/** Best first, and newest first among equals. */
const byVotes = (a: ProposalRow, b: ProposalRow) => b.up - b.down - (a.up - a.down) || b.id - a.id;
/**
 * The numbers in the order that they stand in. Votes decide that only the first time: a row that moves while somebody
 * is about to press gets the vote that was meant for another one. What comes in later goes to the end, or on top when
 * it is your own. What is gone keeps its place, for when it is opened again.
 */
export function stay(before: number[] | null, rows: ProposalRow[], me: number): number[] {
  const sorted = [...rows].sort(byVotes);
  if (!before) return sorted.map((p) => p.id);
  const fresh = sorted.filter((p) => !before.includes(p.id));
  const ids = (mine: boolean) => fresh.filter((p) => (p.author?.id === me) === mine).map((p) => p.id);
  return [...ids(true), ...before, ...ids(false)];
}
export const inOrderOf = (order: number[], rows: ProposalRow[]) => [...rows].sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));

/** The first words of a text, up to a whole word. */
export function shorten(text: string, max: number) {
  if (text.length <= max) return text;
  const start = text.slice(0, max - 1);
  const words = /\s/.test(text[max - 1]!) ? start : start.replace(/\s+\S*$/, "");
  return `${words.trimEnd()}…`;
}

/** What else changes along with an idea: how many there are of a piece of software, and what became a project. */
export const followIdeas = () => void Promise.all([refreshLive(SOFTWARE), refreshLive("/api/projects")]);

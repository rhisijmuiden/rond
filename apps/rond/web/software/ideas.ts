import { ApiError, put, refreshLive } from "@rond/ui";
import type { Decision, Picture, Proposal, ProposalRow, Software } from "../../shared/software/contract";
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
    call: () =>
      put<Proposal>(`${proposalUrl(p.id)}/vote`, { vote: to }).catch((error) => {
        throw error instanceof ApiError && error.code === "proposal_decided" ? new ApiError(409, "vote_late", "vote_late") : error;
      }),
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

export type Way = "approve" | "decline";
/**
 * How it stands with what a lead is deciding. "worked": it was pressed here, no certain answer came, and it is now what
 * they asked for. "late": it was decided in another way. That can have been the same person in another tab, so
 * nothing on the screen says who it was.
 */
export function standing(state: Decision, way: Way, { tried, error }: { tried: boolean; error: unknown }): "open" | "worked" | "late" {
  if (state === "open") return "open";
  return tried && !isRefusal(error) && state === (way === "approve" ? "approved" : "declined") ? "worked" : "late";
}
/** The server said no, so nothing was done. */
export const isRefusal = (error: unknown) => error instanceof ApiError && error.status >= 400 && error.status < 500;

/** Words of a lead, kept for when they come back to it. */
export const hasBegun = ({ name, about, answer }: { name: string | null; about: string | null; answer: string }) => name !== null || about !== null || !!answer;
/** The idea is no longer the one that they began to decide about. */
export const isAnother = ({ version }: { version: string | null }, now: Pick<Proposal, "version">) => !!version && version !== now.version;

/** What somebody can change in an idea or a plan, and which version of it they had when they began. */
export interface Changing {
  title: string;
  why: string;
  what: string;
  softwareId: number | null;
  attachments: Picture[];
  /** null: they did not begin yet. */
  began: { version: string; title: string; why: string; what: string; softwareId: number | null; pictures: string[] } | null;
  /** Somebody else changed it since, and that is in here now. */
  meanwhile: boolean;
}
const WORDS = ["title", "why", "what", "softwareId"] as const;
export const begin = (p: Proposal): Changing => {
  const words = { title: p.title, why: p.why, what: p.what, softwareId: p.software?.id ?? null };
  return { ...words, attachments: p.pictures, began: { ...words, version: p.version, pictures: p.pictures.map(({ id }) => id) }, meanwhile: false };
};
/** It is another version by now: the words that this person changed stay, and so do their new pictures. The rest is as it is now. */
export function goOn(draft: Changing, p: Proposal, most: number): Changing {
  const { began } = draft;
  const now = begin(p);
  if (!began) return now;
  if (began.version === p.version) return draft;
  const words = Object.fromEntries(WORDS.map((key) => [key, draft[key] === began[key] ? now[key] : draft[key]])) as Pick<Changing, (typeof WORDS)[number]>;
  const there = now.began!.pictures;
  const mine = draft.attachments.filter(({ id }) => !began.pictures.includes(id) && !there.includes(id));
  // After an answer that got lost it is only what this person did. Then there is nothing to tell.
  const other = WORDS.some((key) => now[key] !== began[key] && now[key] !== draft[key]) || (there.join() !== began.pictures.join() && there.join() !== draft.attachments.map(({ id }) => id).join());
  return { ...now, ...words, attachments: [...now.attachments, ...mine].slice(0, most), meanwhile: draft.meanwhile || other };
}

type Values = Pick<Software, "name" | "about" | "icon" | "url" | "categoryId">;
/** Whether it is in the list with exactly these values: then it was added, and only the answer got lost. */
export function isAdded(list: Software[], values: Values) {
  const line = (text: string) => text.replace(/\s+/g, " ").trim();
  const address = (url: string) => (URL.canParse(url) ? new URL(url).href : url);
  const all = ({ name, about, icon, url, categoryId }: Values) => JSON.stringify([line(name), line(about), icon, address(url), categoryId]);
  return list.some((s) => !s.archived && all(s) === all(values));
}

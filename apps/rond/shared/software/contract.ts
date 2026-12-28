import type { Comment, Person } from "../projects/contract.ts";

/** What the server sends, as agreed in docs/api-contract.md under "Software" and "Ideas and plans". */

/** The pictures that somebody can pick for a piece of software. The page knows what each looks like. */
export const ICONS = ["app", "tv", "radio", "microphone", "camera", "phone", "website", "calendar", "chart", "people", "files", "server"] as const;
export type Icon = (typeof ICONS)[number];

/** Something that the team looks after. */
export interface Software {
  id: number;
  name: string;
  /** One line: what it is for. */
  about: string;
  icon: Icon;
  /** Where it is, or "". */
  url: string;
  /** Not in use any more: only staff get it, and nothing new can be about it. */
  archived: boolean;
  /** Where a bug goes. null: whoever reports it picks one. */
  categoryId: number | null;
  /** Who gets a bug, from that category. */
  goesTo: Person[];
  /** Open tickets. Only the number: what is in them is between the reporter and staff. */
  bugs: number;
  /** Ideas that wait for an answer. */
  ideas: number;
}
/** Just enough to say what something is about. */
export type SoftwareName = Pick<Software, "id" | "name" | "icon">;

export const PROPOSALS = ["idea", "plan"] as const;
/** An idea comes from anybody. A plan comes from staff, mostly with a sketch. */
export type ProposalKind = (typeof PROPOSALS)[number];
export type Decision = "open" | "approved" | "declined";

export interface Picture {
  id: string;
  name: string;
  width: number;
  height: number;
}
export interface ProposalCan {
  vote: boolean;
  /** Change the words and the pictures. */
  change: boolean;
  /** Approve or decline, and open again what was declined. */
  decide: boolean;
  /** Take it away. */
  remove: boolean;
  /** Delete what somebody else said. */
  erase: boolean;
}
/** An idea or a plan in a list. Everybody who signs in can read them all. */
export interface ProposalRow {
  id: number;
  kind: ProposalKind;
  title: string;
  /** An idea has only this text. In a plan it is what the plan is good for. */
  why: string;
  software: SoftwareName | null;
  /** null: the account was deleted. */
  author: Person | null;
  createdAt: string;
  /** The first picture. */
  picture: Picture | null;
  /** "Useful" for an idea, "this first" for a plan. Who voted, nobody gets to see. */
  up: number;
  /** "Not useful". Always 0 for a plan. */
  down: number;
  /** What you voted. */
  mine: "up" | "down" | null;
  comments: number;
  /** Something for you that you have not seen. */
  news: boolean;
  state: Decision;
  decidedAt: string | null;
  /** What was said with the decision, or "". */
  answer: string;
  /** What it became. null as well when you may not see that project, or when it was deleted. */
  project: { id: number; name: string } | null;
  can: ProposalCan;
}
export type Proposal = Omit<ProposalRow, "comments"> & {
  /** What the plan is. "" for an idea. */
  what: string;
  /** Other words, pictures or software: another version. Goes along with a decision, so that nobody decides about what they did not see. */
  version: string;
  pictures: Picture[];
  /** Oldest first. Never with `staffOnly`. */
  comments: Comment[];
};
export const MAX = { name: 60, about: 140, url: 500, title: 90, why: 2000, what: 5000, answer: 1000, pictures: 6 } as const;

import type { ProposalKind } from "../software/contract.ts";
import type { Column } from "./places.ts";

/** What the server sends, as agreed in docs/api-contract.md under "Projects". */
export interface Person {
  id: number;
  name: string;
}
export const KINDS = ["task", "bug", "feature"] as const;
export type Kind = (typeof KINDS)[number];
/** The first and the last day, like "2026-12-28". Both or neither. */
export interface Days {
  start: string | null;
  end: string | null;
}
export interface Subtask extends Days {
  id: number;
  name: string;
  kind: Kind;
  done: boolean;
  /** Who does it. null: nobody, or the account was deleted. */
  person: Person | null;
  /** Only for staff: `person` and `done` come from this ticket. */
  ticket?: { id: number; status: "new" | "busy" | "waiting" | "done" };
}
export interface Comment {
  id: number;
  /** null: the account was deleted. */
  author: Person | null;
  at: string;
  body: string;
  /** Only for staff: it was said while the project was hidden. Nobody else ever gets it. */
  staffOnly?: true;
}
export interface Can {
  vote: boolean;
  /** Tick subtasks off, and take one that nobody has. */
  tick: boolean;
  /** Add, change, order and delete subtasks. */
  change: boolean;
  /** Everything about the project itself, and giving work to somebody else. */
  lead: boolean;
  /** Is on it, so can stop. */
  leave: boolean;
  /** Delete the project, and what somebody else said. */
  erase: boolean;
}
/** A project in a list. */
export interface ProjectRow extends Days {
  id: number;
  name: string;
  /** What it is about. Can be "". */
  about: string;
  column: Column;
  hidden: boolean;
  /** When it was finished. null: it is on the board. */
  doneAt: string | null;
  /** Whom a lead put on it. Whoever still has a subtask to do is on it too: the page adds them. */
  people: Person[];
  votes: number;
  voted: boolean;
  /** Something that you have not seen. */
  news: boolean;
  /** How many comments you may read. */
  comments: number;
  subtasks: Subtask[];
  can: Can;
  /** The idea or the plan that it was. The server always sends it. Optional only until every fixture of the page has it. */
  from: { id: number; kind: ProposalKind; author: Person | null } | null;
}
export type Project = Omit<ProjectRow, "comments"> & { comments: Comment[] };

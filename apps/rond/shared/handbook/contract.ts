import type { Doc } from "./format.ts";

/** What the server sends, as agreed in docs/api-contract.md under "Handbook" and "Links". */
export interface Name {
  en: string;
  nl: string;
}
export interface Person {
  id: number;
  name: string;
}
/** A main category. Not the same as a category of tickets. */
export interface HandbookCategory {
  id: number;
  name: Name;
}
export type Kind = "explanation" | "howto";

/** An article in a list. */
export interface ArticleRow {
  id: number;
  title: string;
  kind: Kind;
  categoryId: number;
  /** How many steps a how-to has. 0 for an explanation. */
  steps: number;
  /** When somebody last said whether it is right, or repaired it. Nobody yet: when it was first published. */
  lookedAt: string;
  /** Who said that something is wrong, until somebody says that it is right again. More of them: the first. */
  problem: { by: Person | null } | null;
  /** Put aside. */
  archived: boolean;
}
/** A title that somebody missed. It has the number that the article will have. */
export interface ToWrite {
  id: number;
  title: string;
  /** null: the account was deleted. */
  by: Person | null;
  at: string;
}
export interface Handbook {
  /** In their order. */
  categories: HandbookCategory[];
  /** All of them, also those that were put aside. */
  articles: ArticleRow[];
  /** Newest first. */
  toWrite: ToWrite[];
  /** Your own, newest first. articleId: null for a new article. */
  drafts: Pick<Draft, "id" | "articleId" | "title">[];
}
export interface Found {
  articles: (ArticleRow & { found?: { in: "alsoCalled" | "text"; line: string } })[];
  links: Link[];
  /** Nothing has all the words. These have a name that looks like it. */
  loose: boolean;
}

export interface Version {
  id: number;
  by: Person | null;
  at: string;
}
/** What somebody writes. */
export interface Written {
  kind: Kind;
  title: string;
  /** Other words that people look for, with commas. Can be "". */
  alsoCalled: string;
  doc: Doc;
}
export interface Article extends ArticleRow, Written {
  /** The newest one: what everybody sees. */
  version: Version;
  /** The last "It worked" or "Still right". */
  checked: { id: number; by: Person | null; at: string } | null;
  /** What stands on top, oldest first. */
  problems: { id: number; by: Person | null; at: string; text: string }[];
  /** The links that say this article belongs to them, or whose address stands in the text. */
  links: Link[];
  /** Articles that this one has a link to, or that have a link to this one. */
  related: ArticleRow[];
  /** Others who are changing it: their draft was saved in the last hour. */
  writing: Person[];
  /** Your own draft of it. */
  draftId: number | null;
}
/** The answer for an article that is still to write: it has no `version`. */
export interface Missing extends ToWrite {
  writing: Person[];
  draftId: number | null;
}

export interface Draft extends Written {
  id: number;
  /** Of an article, or of a title that is still to write. null: a new article. */
  articleId: number | null;
  /** null: nothing picked. An article that is there already stays where it is. */
  categoryId: number | null;
  /** The version you started from. null: there was none, or it was destroyed. */
  baseVersionId: number | null;
  savedAt: string;
}

export interface Link {
  id: number;
  categoryId: number;
  name: string;
  url: string;
  /** What it is for, in one line. Can be "". */
  purpose: string;
  /** Other words that people look for. Can be "". */
  alsoCalled: string;
  /** Only works on the network of the studio. */
  onlyHere: boolean;
  /** The article that belongs to it. */
  articleId: number | null;
  /** Who changed it last. null: nobody since it was added. */
  changed: { by: Person | null; at: string } | null;
}
export interface Links {
  categories: HandbookCategory[];
  links: Link[];
}

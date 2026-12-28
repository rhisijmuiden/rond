import type { Draft } from "../../shared/handbook/contract";
import { toText } from "../../shared/handbook/text";

const LONGEST = 90;
const short = (line = "") => (line.length > LONGEST ? `${line.slice(0, LONGEST).trimEnd()}\u2026` : line);

/** The first line in which two texts differ, of both: with the same time next to them nobody knows which one is which. */
export function firstDifference(...texts: [Pick<Draft, "title" | "doc">, Pick<Draft, "title" | "doc">]) {
  const [mine, theirs] = texts.map(({ title, doc }) => [title, ...toText(doc).split("\n")].filter((line) => line.trim())) as [string[], string[]];
  const at = mine.findIndex((line, i) => line !== theirs[i]);
  const from = at < 0 ? mine.length : at;
  return [short(mine[from]), short(theirs[from])];
}

import type { Link } from "./contract.ts";

/** Looking something up, on the server (articles and links) and on the page with links. No index: every article is read. */
const LETTER = /[\p{L}\p{N}]/u;

/** Small letters without accents. "Back-up" and "camera's" are one word, and "e-mail" is "email". */
export const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/(\p{L})['’-](?=\p{L})/gu, "$1");
export const wordsOf = (q: string) => fold(q).split(/\s+/).filter(Boolean).slice(0, 8);

/** Where a word stands: 2 = a word of its own, 1 = a part of one, 0 = nowhere. */
function place(text: string, word: string) {
  let found = 0;
  for (let i = text.indexOf(word); i >= 0; i = text.indexOf(word, i + 1)) {
    if (!LETTER.test(text[i - 1] ?? " ") && !LETTER.test(text[i + word.length] ?? " ")) return 2;
    found = 1;
  }
  return found;
}
/** Title before other names before text, and a whole word before a part of one. */
const POINTS = [[0, 70, 100], [0, 50, 90], [0, 10, 20]];
export type Folded = readonly [title: string, alsoCalled: string, text: string];
export const foldLink = ({ name, alsoCalled, purpose, url }: Link): Folded => [fold(name), fold(alsoCalled), fold(`${purpose}\n${url}`)];

/** 0 when one of the words is nowhere. */
function score(item: Folded, words: readonly string[]) {
  let sum = 0;
  for (const word of words) {
    const best = Math.max(...item.map((text, i) => POINTS[i]![place(text, word)]!));
    if (!best) return 0;
    sum += best;
  }
  return sum;
}

const pieces = (word: string) => Array.from({ length: word.length - 2 }, (_, i) => word.slice(i, i + 3));
const letters = (word: string) => [...word].sort().join("");
/** For who made a typing error: how much of each word is in one word of the title or the other names. From a half on it counts. The same letters in another order ("wfii") count in full. */
function resembles([title, alsoCalled]: Folded, words: readonly string[]) {
  const long = words.filter((word) => word.length >= 4);
  if (!long.length) return 0;
  const there = `${title} ${alsoCalled}`.split(/[^\p{L}\p{N}]+/u);
  const total = long.reduce((sum, word) => sum + Math.max(...there.map((other) => (other.length === word.length && letters(other) === letters(word) ? 1 : pieces(word).filter((p) => other.includes(p)).length / (word.length - 2)))), 0);
  return total / long.length;
}

/** The best ones first, and what is marked `last` behind all of those. `loose`: nothing had all the words, these resemble them. */
export function find<T extends { folded: Folded; last?: boolean }>(items: readonly T[], q: string, max = 100): { found: T[]; loose: boolean } {
  const words = wordsOf(q);
  const best = (points: (item: Folded) => number, from: number) =>
    items.map((item) => ({ item, n: points(item.folded) })).filter((x) => x.n >= from).sort((a, b) => Number(a.item.last ?? false) - Number(b.item.last ?? false) || b.n - a.n).slice(0, max).map((x) => x.item);
  if (!words.length) return { found: [], loose: false };
  const found = best((item) => score(item, words), 1);
  return found.length ? { found, loose: false } : { found: best((item) => resembles(item, words), 0.5), loose: true };
}

/**
 * A text in pieces, to mark the words that somebody looked for. fold() leaves characters out ("e-mail" is found with
 * "email"), so this keeps for every letter that is left where it stands in the text.
 */
export function marked(text: string, q: string): { text: string; hit: boolean }[] {
  const letters = [...text];
  const from: number[] = [];
  const to: number[] = [];
  let folded = "";
  let at = 0;
  letters.forEach((letter, i) => {
    const joins = /['’-]/.test(letter) && /[\p{L}\p{M}]/u.test(letters[i - 1] ?? "") && /\p{L}/u.test(letters[i + 1] ?? "");
    const left = joins ? "" : fold(letter);
    for (let k = 0; k < left.length; k++) {
      from.push(at);
      to.push(at + letter.length);
    }
    folded += left;
    at += letter.length;
  });
  const hits = new Array<boolean>(text.length).fill(false);
  for (const word of wordsOf(q)) for (let i = folded.indexOf(word); i >= 0; i = folded.indexOf(word, i + 1)) hits.fill(true, from[i], to[i + word.length - 1]);
  const out: { text: string; hit: boolean }[] = [];
  for (let start = 0, end = 0; start < text.length; start = end) {
    while (end < text.length && hits[end] === hits[start]) end++;
    out.push({ text: text.slice(start, end), hit: hits[start]! });
  }
  return out;
}

/** A line can be a whole article, and marked() looks at every letter. So this looks in pieces, that overlap more than a word is long. */
const PIECE = 2_000;
const OVERLAP = 600;

/** The line in which a word stands, to show under the title. Undefined when all words are in the title. */
export function lineWith(text: string, title: string, q: string, longest = 140) {
  const name = fold(title);
  const words = wordsOf(q).filter((word) => !name.includes(word));
  const has = (part: string) => {
    const folded = fold(part);
    return words.some((word) => folded.includes(word));
  };
  const line = words.length ? text.split("\n").find(has) : undefined;
  if (!line || line.length <= longest) return line;
  let start = 0;
  while (start + PIECE < line.length && !has(line.slice(start, start + PIECE))) start += PIECE - OVERLAP;
  const [first] = marked(line.slice(start, start + PIECE), words.join(" "));
  const from = start + (first!.hit ? 0 : Math.max(0, first!.text.length - Math.floor(longest / 3)));
  return `${from ? "\u2026" : ""}${line.slice(from, from + longest)}${from + longest < line.length ? "\u2026" : ""}`;
}

import type { Written } from "./contract.ts";
import type { Block } from "./format.ts";
import { hrefsOf, imagesOf, toText } from "./text.ts";

type Kind = "same" | "gone" | "new";
export type Piece = { kind: Kind; text: string };
type Text = Pick<Written, "kind" | "doc">;
/** `step`: its number in a numbered list, 0 when it is something else. */
export type Change = { step: number; block: Block } & ({ kind: Kind } | { kind: "changed"; pieces: Piece[] });

/** The longest row that two lists have in common, as pairs of places. `limit` keeps a very long list from taking forever. */
function common(a: readonly string[], b: readonly string[], limit = 4_000_000): [number, number][] {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const [n, m] = [a.length - start - end, b.length - start - end];
  const pairs: [number, number][] = Array.from({ length: start }, (_, i) => [i, i]);
  if (n && m && n * m <= limit) {
    const width = m + 1;
    const table = new Uint32Array((n + 1) * width);
    for (let i = n - 1; i >= 0; i--)
      for (let j = m - 1; j >= 0; j--)
        table[i * width + j] = a[start + i] === b[start + j] ? table[(i + 1) * width + j + 1]! + 1 : Math.max(table[(i + 1) * width + j]!, table[i * width + j + 1]!);
    for (let i = 0, j = 0; i < n && j < m; ) {
      if (a[start + i] === b[start + j]) pairs.push([start + i++, start + j++]);
      else if (table[(i + 1) * width + j]! >= table[i * width + j + 1]!) i++;
      else j++;
    }
  }
  for (let k = end; k > 0; k--) pairs.push([a.length - k, b.length - k]);
  return pairs;
}

/** Walks along both lists. `between` gets the places in `a` and in `b` of what is different before the next thing that is the same. */
function walk(a: readonly string[], b: readonly string[], same: (i: number, j: number) => void, between: (a: [from: number, to: number], b: [from: number, to: number]) => void) {
  let [i, j] = [0, 0];
  for (const [x, y] of [...common(a, b), [a.length, b.length] as const]) {
    if (x > i || y > j) between([i, x], [j, y]);
    if (x < a.length) same(x, y);
    [i, j] = [x + 1, y + 1];
  }
}

/** The difference between two texts, word by word. */
export function words(before: string, after: string): Piece[] {
  const split = (text: string) => text.match(/\s+|[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu) ?? [];
  const [a, b] = [split(before), split(after)];
  const pieces: Piece[] = [];
  const add = (kind: Kind, text: string) => {
    const last = pieces.at(-1);
    if (last?.kind === kind) last.text += text;
    else if (text) pieces.push({ kind, text });
  };
  walk(a, b, (i) => add("same", a[i]!), (gone, added) => {
    add("gone", a.slice(...gone).join(""));
    add("new", b.slice(...added).join(""));
  });
  return pieces;
}

/** The parts of an article. An item of a list is one by itself: a word in step 4 says nothing about the other steps. */
function partsOf({ kind, doc }: Text) {
  let step = 0;
  return doc.content.flatMap((block): { block: Block; step: number }[] => {
    if (kind === "explanation") step = 0; // there every list begins at 1
    if (block.type === "orderedList") return block.content.map((item) => ({ block: { ...block, content: [item] }, step: ++step }));
    if (block.type === "bulletList") return block.content.map((item) => ({ block: { ...block, content: [item] }, step: 0 }));
    if (block.type === "taskList") return block.content.map((item) => ({ block: { ...block, content: [item] }, step: 0 }));
    return [{ block, step: 0 }];
  });
}

/** What the words of a part do not tell: its pictures, and the addresses of its links. */
const behind = (block: Block) => JSON.stringify([imagesOf(block).map(({ id }) => id), hrefsOf(block)]);

/** What is different between two versions: whole parts, and the words within a part that is still the same kind of thing. */
export function compare(before: Text, after: Text): Change[] {
  const [a, b] = [partsOf(before), partsOf(after)];
  // The check always writes the same block the same way, so the JSON tells whether it is the same one.
  const json = (parts: typeof a) => parts.map(({ block }) => JSON.stringify(block));
  const changes: Change[] = [];
  walk(json(a), json(b), (_, j) => void changes.push({ kind: "same", ...b[j]! }), (gone, added) => {
    const [olds, nows] = [a.slice(...gone), b.slice(...added)];
    for (let i = 0; i < Math.max(olds.length, nows.length); i++) {
      const [old, now] = [olds[i], nows[i]];
      const pieces = old && now && old.block.type === now.block.type && behind(old.block) === behind(now.block) ? words(toText(old.block), toText(now.block)) : [];
      if (now && pieces.some(({ kind }) => kind !== "same")) changes.push({ kind: "changed", ...now, pieces });
      else {
        if (old) changes.push({ kind: "gone", ...old });
        if (now) changes.push({ kind: "new", ...now });
      }
    }
  });
  return changes;
}

import { type Block, type Doc } from "./format.ts";
import { toText } from "./text.ts";

export type Piece = { kind: "same" | "gone" | "new"; text: string };
export type Change = { kind: "same" | "gone" | "new"; block: Block } | { kind: "changed"; before: Block; after: Block; pieces: Piece[] };

/** The longest row that two lists have in common, as pairs of places. `limit` keeps a very long list from taking forever. */
function common<T>(a: readonly T[], b: readonly T[], limit = 4_000_000): [number, number][] {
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
        table[i * width + j] = a[start + i] === b[start + j] ? table[(i + 1) * width + j + 1] + 1 : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
    for (let i = 0, j = 0; i < n && j < m; ) {
      if (a[start + i] === b[start + j]) pairs.push([start + i++, start + j++]);
      else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) i++;
      else j++;
    }
  }
  for (let k = end; k > 0; k--) pairs.push([a.length - k, b.length - k]);
  return pairs;
}

function merge<T, R>(a: readonly T[], b: readonly T[], same: (i: number, j: number) => R, between: (a: readonly T[], b: readonly T[]) => R[]): R[] {
  const out: R[] = [];
  let [i, j] = [0, 0];
  for (const [x, y] of [...common(a, b), [a.length, b.length] as [number, number]]) {
    if (x > i || y > j) out.push(...between(a.slice(i, x), b.slice(j, y)));
    if (x < a.length) out.push(same(x, y));
    [i, j] = [x + 1, y + 1];
  }
  return out;
}

function words(before: string, after: string): Piece[] {
  const split = (text: string) => text.match(/\s+|[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu) ?? [];
  const [a, b] = [split(before), split(after)];
  const pieces = merge<string, Piece>(a, b, (i) => ({ kind: "same", text: a[i] }), (x, y) => [
    ...(x.length ? [{ kind: "gone" as const, text: x.join("") }] : []),
    ...(y.length ? [{ kind: "new" as const, text: y.join("") }] : []),
  ]);
  return pieces.reduce<Piece[]>((all, p) => (all.at(-1)?.kind === p.kind ? [...all.slice(0, -1), { ...p, text: all.at(-1)!.text + p.text }] : [...all, p]), []);
}

/** What is different between two versions: whole blocks, and within a block that stayed the same kind the words. */
export function compare(before: Doc, after: Doc): Change[] {
  // The check always writes the same block the same way, so the JSON tells whether it is the same one.
  const [a, b] = [before, after].map((doc) => doc.content.map((block) => JSON.stringify(block)));
  const read = (json: string) => JSON.parse(json) as Block;
  return merge<string, Change>(a, b, (i) => ({ kind: "same", block: before.content[i] }), (gone, added) => {
    const out: Change[] = [];
    const paired = Math.min(gone.length, added.length);
    for (let i = 0; i < Math.max(gone.length, added.length); i++) {
      const [old, now] = [gone[i] && read(gone[i]), added[i] && read(added[i])];
      if (i < paired && old && now && old.type === now.type && toText(old) !== toText(now)) out.push({ kind: "changed", before: old, after: now, pieces: words(toText(old), toText(now)) });
      else out.push(...(old ? [{ kind: "gone" as const, block: old }] : []), ...(now ? [{ kind: "new" as const, block: now }] : []));
    }
    return out;
  });
}

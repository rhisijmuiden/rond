import type { AnyNode, Block, Doc, Inline, Item } from "./format.ts";

const childrenOf = (node: AnyNode): readonly AnyNode[] => ("content" in node && node.content) || [];
/** The words in a block, without what is around them. */
export const inlineText = (content: readonly AnyNode[] = []): string => content.map((n) => (n.type === "text" ? n.text : n.type === "hardBreak" ? "\n" : "")).join("");

/** The words of an article: a line per block. */
export function toText(node: AnyNode): string {
  if (node.type === "image") return node.attrs.alt;
  const inside = childrenOf(node);
  if (!inside.length || inside[0]!.type === "text" || inside[0]!.type === "hardBreak") return inlineText(inside);
  return inside.map(toText).filter(Boolean).join(node.type === "tableRow" ? " | " : "\n");
}

export const hrefsOf = (node: AnyNode): string[] => (node.type === "text" ? (node.marks ?? []).flatMap((mark) => (mark.type === "link" ? [mark.attrs.href] : [])) : childrenOf(node).flatMap(hrefsOf));
/**
 * What somebody can search for: the words, and the addresses behind them. Without what stands behind ? or #: that is
 * often a row of letters by chance, and a short word would be found in it.
 */
export const searchText = (doc: Doc) => [toText(doc), ...new Set(hrefsOf(doc).filter((href) => !href.startsWith("/")).map((href) => href.replace(/[?#].*$/, "")))].join("\n");

/** Every picture in an article, with its place: that goes back with an error, so that the page can show which one it is. */
export function imagesOf(node: AnyNode, where: string[] = []): { id: string; where: string[] }[] {
  if (node.type === "image") return [{ id: node.attrs.id, where }];
  return childrenOf(node).flatMap((child, i) => imagesOf(child, [...where, "content", String(i)]));
}

/** For "On this page". The id is also on the heading itself. */
export const headingsOf = (doc: Doc) => doc.content.flatMap((block, i) => (block.type === "heading" ? [{ id: `part-${i}`, text: inlineText(block.content) }] : []));

/**
 * What a step is called. Bold words at the beginning are its name when they are a sentence or a line of their own: they
 * stand on a line of their own then, and the text goes on with `rest`. Otherwise it is the first sentence, and the text
 * stays whole, as it does when there is a link in those words. Without the full stop. Empty when the step begins with a picture.
 */
export function nameOf({ content: [first] }: Item): { name: string; rest: Inline[] | null } {
  const inline = (first?.type === "paragraph" && first.content) || [];
  const end = inline.findIndex((piece) => piece.type !== "text" || !piece.marks?.some((mark) => mark.type === "bold"));
  const [bold, after] = end < 0 ? [inline, []] : [inline.slice(0, end), inline.slice(end)];
  const name = inlineText(bold).trim();
  if (name && (/[.?!]$/.test(name) || /^\s*(\n|$)/.test(inlineText(after))) && !bold.flatMap(hrefsOf).length) {
    const rest = [...after];
    while (rest[0] && !inlineText(rest.slice(0, 1)).trim()) rest.shift();
    if (rest[0]?.type === "text") rest[0] = { ...rest[0], text: rest[0].text.trimStart() };
    return { name: name.replace(/\.$/, ""), rest };
  }
  return { name: (/^.*?[.?!](?=\s|$)|^.*/.exec(inlineText(inline).trim())?.[0] ?? "").replace(/\.$/, ""), rest: null };
}
/** The steps of a how-to: all items of the numbered lists at the top level. The first one is step 1. */
export const stepsOf = (doc: Doc): string[] => doc.content.flatMap((block) => (block.type === "orderedList" ? block.content.map((item) => nameOf(item).name) : []));

const isEmpty = (block: AnyNode): boolean => {
  if (block.type === "image") return false;
  if (block.type === "table") return !toText(block).trim() && !imagesOf(block).length;
  const inside = childrenOf(block);
  return !inside.length || (["paragraph", "heading", "codeBlock"].includes(block.type) ? !inlineText(inside).trim() : false);
};
/** What is left of a list, a box or an item when the empty parts are out; null when that is nothing. */
function filled<T extends AnyNode>(block: T): T | null {
  if (["bulletList", "orderedList", "taskList", "callout", "listItem", "taskItem"].includes(block.type)) {
    const content = childrenOf(block).map(filled).filter((child) => child !== null);
    // An item begins with a line of text, also when that is empty and a picture follows.
    if (content.length && (block.type === "listItem" || block.type === "taskItem") && content[0]!.type !== "paragraph") content.unshift({ type: "paragraph" });
    return content.length ? ({ ...block, content } as T) : null;
  }
  return isEmpty(block) ? null : block;
}
/**
 * Before publishing: without the parts of a template that nobody filled in. A heading goes when there are only empty
 * parts under it. One that stands right above another heading stays: somebody typed that.
 */
export function tidy(doc: Doc): Doc {
  const content: Block[] = [];
  let under: "nothing" | "empty" | "something" = "nothing"; // what there is between this place and the next heading
  for (const block of [...doc.content].reverse()) {
    const left = filled(block);
    if (left?.type === "heading") {
      if (under !== "empty") content.push(left);
      under = "nothing";
    } else if (left) {
      content.push(left);
      under = "something";
    } else if (under === "nothing") under = "empty";
  }
  return { ...doc, content: content.reverse() };
}

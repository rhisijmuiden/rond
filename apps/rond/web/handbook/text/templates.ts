import type { Node } from "@tiptap/pm/model";
import type { Kind } from "../../../shared/handbook/contract";
import type { Block, Doc, Paragraph } from "../../../shared/handbook/format";

type T = (key: string) => string;

/** The headings of the templates. `articleText.hints` has a hint with the same name, for the empty place below it. */
const PARTS = ["purpose", "inside", "place", "broken", "worked", "stuck"] as const;

/** What somebody begins with: "Explanation", "How-to" and "Blank" in the dialog "New article". */
export function template(which: "explanation" | "howto" | "empty", t: T): Doc {
  const empty: Paragraph = { type: "paragraph" };
  const item = { type: "listItem" as const, content: [empty] };
  const part = (name: (typeof PARTS)[number]): Block => ({ type: "heading", content: [{ type: "text", text: t(`articleText.parts.${name}`) }] });
  const content: Record<typeof which, Block[]> = {
    explanation: [empty, part("purpose"), empty, part("inside"), empty, part("place"), empty, part("broken"), empty],
    howto: [
      empty,
      { type: "callout", attrs: { kind: "need" }, content: [{ type: "bulletList", content: [item] }] },
      { type: "orderedList", content: [item, item, item] },
      part("worked"),
      { type: "taskList", content: [{ type: "taskItem", content: [empty] }] },
      part("stuck"),
      empty,
    ],
    empty: [empty],
  };
  return { type: "doc", v: 1, content: content[which] };
}

/** Which heading of a template this is. An article is in the language of who wrote it, so it looks in all of them. */
export const partsIn = (...languages: T[]) => new Map(languages.flatMap((t) => PARTS.map((name) => [t(`articleText.parts.${name}`), name] as const)));

/** What stands in the empty places of the editor. It is never in the text itself: what is around such a place tells which one it is. */
export function hintsIn(doc: Node, kind: Kind, parts: ReadonlyMap<string, string>) {
  const hints: { at: number; size: number; hint: string }[] = [];
  const say = (node: Node, at: number, hint: string | undefined) => {
    if (hint && node.isTextblock && node.content.size === 0) hints.push({ at, size: node.nodeSize, hint });
  };
  const items = (list: Node, at: number, hintOf: () => string | undefined) => list.forEach((item, offset) => say(item.firstChild!, at + offset + 2, hintOf()));

  let steps = 0;
  doc.forEach((block) => void (steps += block.type.name === "orderedList" ? block.childCount : 0));
  let step = 0;
  let part: string | undefined;
  doc.forEach((block, at, i) => {
    const above = part;
    part = undefined;
    switch (block.type.name) {
      case "heading":
        part = parts.get(block.textContent.trim());
        return;
      case "paragraph":
        return say(block, at, i > 0 ? above : doc.childCount === 1 ? "start" : kind);
      case "codeBlock":
        return say(block, at, "command");
      case "taskList":
        return items(block, at, () => (above === "worked" ? "worked" : "tick"));
      case "orderedList":
        return items(block, at, () => (kind !== "howto" ? undefined : ++step === 1 ? "first" : step === steps ? "last" : "next"));
      case "callout":
        if (block.attrs.kind === "need") block.forEach((inner, offset) => (inner.type.name === "bulletList" ? items(inner, at + offset + 1, () => "need") : say(inner, at + offset + 1, "need")));
        return;
      case "table":
        if (!block.textContent) block.firstChild!.forEach((cell, offset, column) => say(cell.firstChild!, at + offset + 3, ["what", "address"][column]));
    }
  });
  return hints;
}

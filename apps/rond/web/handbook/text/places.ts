import { Fragment, NodeRange, type Node } from "@tiptap/pm/model";
import { AllSelection, NodeSelection, Selection, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { findWrapping } from "@tiptap/pm/transform";
import type { AnyNode } from "../../../shared/handbook/format";
import { nameOf } from "../../../shared/handbook/text";

/** Where things go in a text, and what the buttons and keys do that Tiptap does not do by itself. Each gives a change that nobody sees until it is dispatched. */

interface Place {
  from: number;
  to: number;
}
const isList = (node: Node) => /List$/.test(node.type.name);
const isEmptyLine = (node: Node | null | undefined) => node?.type.name === "paragraph" && !node.content.size;

/** The first place of a word. Half of it can be bold, so it looks block by block. Or it is in the address behind other words: then those. */
export function placeOf(doc: Node, word: string): Place | null {
  let found: Place | null = null;
  doc.descendants((node, pos) => {
    if (found || !node.isTextblock) return !found;
    // Every leaf counts for one, so an index is a place.
    const at = node.textBetween(0, node.content.size, undefined, "\n").indexOf(word);
    if (at >= 0) found = { from: pos + 1 + at, to: pos + 1 + at + word.length };
    node.forEach((piece, offset) => {
      if (!found && piece.marks.some((mark) => mark.attrs.href?.includes(word))) found = { from: pos + 1 + offset, to: pos + 1 + offset + piece.nodeSize };
    });
    return false;
  });
  return found;
}

/** What the server refused: "content", 3, "content", 0 and so on. It never saw the pictures that are still on their way. */
export function selectionAt(doc: Node, path: readonly (string | number)[]): Selection {
  let node = doc;
  let at = -1;
  for (let i = path.indexOf("content"); path[i] === "content"; i += 2) {
    let left = Number(path[i + 1]);
    let child = 0;
    let offset = 0;
    while (child < node.childCount && (node.child(child).attrs.waiting || left-- > 0)) offset += node.child(child++).nodeSize;
    if (child === node.childCount) break;
    at += 1 + offset;
    node = node.child(child);
  }
  if (node.type.name === "image") return NodeSelection.create(doc, at);
  return node.isText ? TextSelection.create(doc, at, at + node.nodeSize) : Selection.near(doc.resolve(at + 1));
}

/**
 * Puts something below the block with the cursor, and gives its place. A picture stays in its step; a table goes below that
 * step, and the steps go on after it. An empty line, step or box makes way for it. It never splits a sentence.
 */
export function putBelow(tr: Transaction, node: Node): number {
  const { $to } = tr.selection;
  const only = Fragment.from(node);
  const put = (from: number, to = from) => {
    tr.replaceWith(from, to, node);
    return from;
  };
  /** Nothing in it but the empty line with the cursor. */
  const isEmpty = (depth: number): boolean => (depth === $to.depth ? isEmptyLine($to.parent) : $to.node(depth).childCount === 1 && isEmpty(depth + 1));
  for (let depth = $to.depth; depth > 0; depth--) {
    const parent = $to.node(depth);
    const index = $to.indexAfter(depth);
    const inside = depth < $to.depth;
    if (inside && isEmpty(depth + 1) && parent.canReplace(index - 1, index, only)) return put($to.before(depth + 1), $to.after(depth + 1));
    if (parent.canReplace(index, index, only)) return put(inside ? $to.after(depth + 1) : $to.pos);
    if (depth > 1 || !isList(parent) || isEmpty(1)) continue;
    let end = $to.after(2);
    if (isEmpty(2)) {
      tr.delete($to.before(2), end);
      end = $to.before(2);
    }
    const $end = tr.doc.resolve(end);
    if (!$end.nodeBefore) return put($end.before());
    if (!$end.nodeAfter) return put($end.after());
    tr.split(end);
    return put(end + 1);
  }
  if (!$to.depth) return put($to.pos);
  return isEmpty(1) ? put($to.before(1), $to.after(1)) : put($to.after(1));
}

/** The cursor goes to the empty line at a place. There is none? Then it makes one. */
export function cursorAt(tr: Transaction, at: number): Transaction {
  if (!isEmptyLine(tr.doc.resolve(at).nodeAfter)) tr.insert(at, tr.doc.type.schema.nodes.paragraph!.create());
  return tr.setSelection(TextSelection.create(tr.doc, at + 1));
}
const cursorIn = (tr: Transaction, at: number) => tr.setSelection(Selection.near(tr.doc.resolve(at + 1)));

export function putPicture(tr: Transaction, waiting: string): Transaction {
  const at = putBelow(tr, tr.doc.type.schema.nodes.image!.create({ waiting }));
  return cursorAt(tr, at + 1);
}

export function putTable({ tr, schema }: EditorState): Transaction {
  const row = (type: string) => ({ type: "tableRow", content: Array(2).fill({ type, content: [{ type: "paragraph" }] }) });
  return cursorIn(tr, putBelow(tr, schema.nodeFromJSON({ type: "table", content: [row("tableHeader"), ...Array(3).fill(row("tableCell"))] })));
}

/** "Mind this" and "What you need". In a box it changes the kind of it, or takes it away. */
export function toggleBox({ tr, schema, selection: { $from, $to } }: EditorState, kind: "careful" | "need"): Transaction {
  const top = $from.depth ? $from.node(1) : null;
  if (top?.type.name === "callout") {
    if (top.attrs.kind !== kind) return tr.setNodeAttribute($from.before(1), "kind", kind);
    return tr.lift(new NodeRange(tr.doc.resolve($from.start(1)), tr.doc.resolve($from.end(1)), 1), 0);
  }
  const type = schema.nodes.callout!;
  const range = $from.blockRange($to, (node) => node === tr.doc);
  const blocks = range ? tr.doc.content.content.slice(range.startIndex, range.endIndex) : [];
  const wrapping = range && findWrapping(range, type, { kind });
  if (wrapping && !isEmptyLine(top) && blocks.every(({ type: { name } }) => name === "paragraph" || (kind === "need" && name === "bulletList"))) return tr.wrap(range, wrapping);
  const line = { type: "paragraph" };
  const content = kind === "need" ? { type: "bulletList", content: [{ type: "listItem", content: [line] }] } : line;
  return cursorIn(tr, putBelow(tr, schema.nodeFromJSON({ type: "callout", attrs: { kind }, content: [content] })));
}

/** "Command": of the paragraphs that are selected, or an empty one below. A few words within a line only get the look of it. */
export function toggleCommand({ tr, schema, selection: { $from, $to, from, to, empty } }: EditorState): Transaction {
  const { nodes, marks } = schema;
  if ($from.parent.type === nodes.codeBlock) return tr.setBlockType(from, to, nodes.paragraph!);
  const range = $from.blockRange($to);
  const isText = !empty && range && range.parent.content.content.slice(range.startIndex, range.endIndex).every((node) => node.type === nodes.paragraph);
  if (!isText) return cursorIn(tr, putBelow(tr, nodes.codeBlock!.create()));
  if ($from.sameParent($to) && to - from < $from.parent.content.size) {
    const code = marks.code!.create();
    return tr.doc.rangeHasMark(from, to, code.type) ? tr.removeMark(from, to, code) : tr.addMark(from, to, code);
  }
  const words = tr.doc.textBetween(range.start, range.end, "\n", "\n");
  const command = nodes.codeBlock!.create(null, schema.text(words));
  // A step begins with a line of text, also when that is empty.
  const line = range.parent.canReplace(range.startIndex, range.endIndex, Fragment.from(command)) ? [] : [nodes.paragraph!.create()];
  tr.replaceWith(range.start, range.end, [...line, command]);
  return tr.setSelection(TextSelection.create(tr.doc, range.start + 2 * line.length + 1 + words.length));
}

/** "Select all" has the empty line at the end too, and a button would make an empty step of that. */
export function withoutLastLine({ tr, doc, selection }: EditorState): Transaction {
  let end = doc.content.size;
  for (let i = doc.childCount - 1; i > 0 && isEmptyLine(doc.child(i)); i--) end -= doc.child(i).nodeSize;
  return selection instanceof AllSelection ? tr.setSelection(TextSelection.between(doc.resolve(0), doc.resolve(end))) : tr;
}

/**
 * Enter in a step with a picture or a command in it: at the end of its first line, or in the empty line at the bottom. That
 * begins the next step, and the picture stays where it is. By itself it would go along to the next one.
 */
export function nextStep({ tr, selection: { $from, empty } }: EditorState): Transaction | null {
  const item = $from.depth > 1 ? $from.node(-1) : null;
  if (!empty || !item || !/Item$/.test(item.type.name) || item.childCount === 1) return null;
  const index = $from.index(-1);
  const isBottom = index === item.childCount - 1 && isEmptyLine($from.parent);
  const isTop = index === 0 && $from.parentOffset === $from.parent.content.size && !isList(item.child(1));
  if (!isBottom && !isTop) return null;
  const end = $from.after(-1);
  if (isBottom) tr.delete($from.before(), $from.after());
  const at = tr.mapping.map(end);
  tr.insert(at, item.type.createAndFill()!);
  return tr.setSelection(TextSelection.create(tr.doc, at + 2));
}

/** Backspace right below a picture, or Delete right above it. The first time that selects it: nobody loses one by accident. */
export function pictureBeside({ tr, selection: { $from, empty } }: EditorState, side: -1 | 1): Transaction | null {
  const { parent, parentOffset } = $from;
  if (!empty || !parent.content.size || !parent.isTextblock || parentOffset !== (side < 0 ? 0 : parent.content.size)) return null;
  const at = side < 0 ? $from.before() - 1 : $from.after();
  return at >= 0 && tr.doc.nodeAt(at)?.type.name === "image" ? tr.setSelection(NodeSelection.create(tr.doc, at)) : null;
}

/** The bold words at the beginning of each step that are its name, as on the page: see nameOf(). `last`: where the last piece of them begins. `space`: how much there is behind them. */
export function namesIn(doc: Node) {
  const names: (Place & { last: number; space: number })[] = [];
  doc.forEach((block, at) => {
    if (block.type.name !== "orderedList") return;
    block.forEach((item, offset) => {
      const line = item.firstChild!;
      const { rest } = nameOf({ type: "listItem", content: [line.toJSON() as AnyNode & { type: "paragraph" }] });
      if (!rest) return;
      let size = 0;
      let last = 0;
      line.forEach((piece, start) => {
        if (start !== size || !piece.marks.some((mark) => mark.type.name === "bold")) return;
        last = start;
        size += piece.nodeSize;
      });
      const from = at + offset + 3;
      names.push({ from, last: from + last, to: from + size, space: /^[^\S\n]*(?=\S)/.exec(line.textBetween(size, line.content.size, undefined, "\n"))?.[0].length ?? 0 });
    });
  });
  return names;
}

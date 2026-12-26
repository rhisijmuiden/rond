import { mergeAttributes, Node, PasteRule, wrappingInputRule, type JSONContent } from "@tiptap/core";
import { Bold } from "@tiptap/extension-bold";
import { Code } from "@tiptap/extension-code";
import { CodeBlock } from "@tiptap/extension-code-block";
import { Document } from "@tiptap/extension-document";
import { HardBreak } from "@tiptap/extension-hard-break";
import { Heading } from "@tiptap/extension-heading";
import { Link } from "@tiptap/extension-link";
import { BulletList, ListItem, ListKeymap, OrderedList, TaskItem, TaskList } from "@tiptap/extension-list";
import { Paragraph } from "@tiptap/extension-paragraph";
import { Table, TableCell, TableHeader, TableRow } from "@tiptap/extension-table";
import { Text } from "@tiptap/extension-text";
import { Dropcursor, Gapcursor, TrailingNode, UndoRedo } from "@tiptap/extensions";
import { safeHref, SPEC, takes } from "../../../shared/handbook/format";

/** "plain" may be in a list, a box or a table; the rest only at the top. The same short list as in format.ts. */
const plain = { group: "block plain" };
const top = { group: "block" };
/** Tiptap knows a list by its group. */
const list = { group: "block plain list" };

const size = (name: "width" | "height") => ({ default: 1, parseHTML: (el: HTMLElement) => takes("image", name, Number(el.getAttribute(name))) ?? 1 });
const Picture = Node.create({
  name: "image",
  ...plain,
  draggable: true,
  addAttributes: () => ({
    id: { default: null, parseHTML: (el) => takes("image", "id", el.dataset.id) ?? null, renderHTML: ({ id }) => (id ? { "data-id": id, src: `/api/attachments/${id}` } : {}) },
    alt: { default: "" },
    width: size("width"),
    height: size("height"),
    /** The name of a picture that is still on its way (pictures.ts). It is in the text already, so its place moves along. */
    waiting: { default: null, parseHTML: (el) => el.dataset.waiting ?? null, renderHTML: ({ waiting }) => (waiting ? { "data-waiting": waiting } : {}) },
  }),
  parseHTML: () => [{ tag: "img[data-id], img[data-waiting]" }],
  renderHTML: ({ HTMLAttributes }) => ["img", HTMLAttributes],
});

const Callout = Node.create({
  name: "callout",
  ...top,
  content: "plain+",
  defining: true,
  addAttributes: () => ({ kind: { default: "careful", parseHTML: (el) => takes("callout", "kind", el.dataset.callout) ?? "careful", renderHTML: ({ kind }) => ({ "data-callout": kind }) } }),
  parseHTML: () => [{ tag: "div[data-callout]" }],
  renderHTML: ({ HTMLAttributes }) => ["div", mergeAttributes({ role: "group" }, HTMLAttributes), 0],
});

/** What can be in an article, and how it behaves while somebody writes. */
export const blocks = [
  Document,
  Text,
  Paragraph.extend(plain),
  Heading.extend({ ...top, addAttributes: () => ({ level: { default: 2, rendered: false } }) }).configure({ levels: [2] }),
  Bold,
  // Without this, code cannot be bold or a link, and an article where it is does not open. What somebody types behind it is ordinary text again.
  Code.extend({ excludes: "", inclusive: false }),
  HardBreak,
  CodeBlock.extend({ ...plain, addAttributes: () => ({}), renderHTML: () => ["pre", ["code", { spellcheck: "false" }, 0]] }),
  // Not "+ ": that is how a telephone number can begin.
  BulletList.extend({
    ...list,
    addInputRules() {
      return [wrappingInputRule({ find: /^[-*]\s$/, type: this.type })];
    },
  }),
  // Only "1. " begins a list, and only when somebody types it. By itself "3. " does too, and that would become number 1.
  OrderedList.extend({
    ...list,
    addAttributes: () => ({}),
    addInputRules() {
      return [wrappingInputRule({ find: /^1\.\s$/, type: this.type, joinPredicate: () => false })];
    },
    addProseMirrorPlugins: () => [],
  }),
  ListItem.extend({ content: "paragraph plain*" }),
  ListKeymap,
  TaskList.extend(list),
  // Without the box of Tiptap: that can be ticked, and an article has nothing to keep that in.
  TaskItem.extend({
    content: "paragraph plain*",
    addAttributes: () => ({}),
    parseHTML: () => [{ tag: 'li[data-type="taskItem"]', priority: 51 }],
    renderHTML: () => ["li", { "data-type": "taskItem" }, 0],
    addNodeView: null,
  }).configure({ nested: true }),
  // Not inclusive: what somebody types behind a link is not in the link.
  Link.extend({
    inclusive: false,
    addAttributes: () => ({ href: { default: null } }),
    // An address that is pasted becomes a link, but not in code. And a link stays what it was: its words can show another address, or half of it.
    addPasteRules() {
      return this.parent!().map(({ find, handler }) => {
        const isDone = ({ state: { doc, schema }, range }: Parameters<typeof handler>[0]) => ["link", "code"].some((name) => doc.rangeHasMark(range.from, range.to, schema.marks[name]!));
        return new PasteRule({ find, handler: (found) => (isDone(found) ? undefined : handler(found)) });
      });
    },
  }).configure({
    openOnClick: false,
    linkOnPaste: false, // that is addressOver()
    isAllowedUri: (href) => safeHref(href) !== null,
    shouldAutoLink: (href) => safeHref(href) !== null,
    HTMLAttributes: { target: null, rel: null, class: null },
  }),
  // Without the view of Tiptap, that has a class of its own instead of "wide".
  Table.extend({ ...top, renderHTML: () => ["div", { class: "wide" }, ["table", ["tbody", 0]]], addNodeView: null }),
  TableRow.extend({ content: "(tableCell | tableHeader)+" }),
  TableHeader.extend({ content: "plain+" }),
  TableCell.extend({ content: "plain+" }),
  Picture,
  Callout,
  UndoRedo,
  Dropcursor.configure({ width: 3, color: "var(--brand-primary-light)" }),
  Gapcursor,
  // On a phone there is no other way to go on after a picture or a table at the end.
  TrailingNode.configure({ notAfter: ["heading"] }),
];

/** An address of Rond itself as a path. Otherwise the link breaks when Rond moves to another address. */
function hrefOf(href: string) {
  const url = safeHref(href) ?? href;
  return (url.startsWith(`${location.origin}/`) && safeHref(url.slice(location.origin.length))) || url;
}

/** What is in the editor, without what only the editor needs: a picture on its way, and what Tiptap keeps with a heading or a cell. */
export function kept({ attrs, marks, content, ...node }: JSONContent): JSONContent {
  const known = SPEC.get(node.type!)?.attrs;
  const inside = content?.filter((child) => !child.attrs?.waiting).map(kept);
  // A box or a cell with only a picture in it is empty now, and that is not allowed.
  if (inside?.length === 0) inside.push({ type: "paragraph" });
  return {
    ...node,
    ...(known && { attrs: Object.fromEntries(Object.keys(known).map((name) => [name, attrs?.[name]])) }),
    ...(marks && { marks: marks.map((mark) => (mark.type === "link" ? { type: "link", attrs: { href: hrefOf(mark.attrs!.href) } } : mark)) }),
    ...(inside && { content: inside }),
  };
}

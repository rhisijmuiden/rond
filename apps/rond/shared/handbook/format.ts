/**
 * How an article is kept. There is no editor in here: this file is all that the server, the page that shows an article
 * and the page that writes one have in common. The shape is that of ProseMirror (type, attrs, content, marks), because
 * it can go into the editor as it is. The names and the short list are ours.
 */
export const FORMAT = 1;

export type Mark = { type: "bold" | "code" } | { type: "link"; attrs: { href: string } };
export type Text = { type: "text"; text: string; marks?: Mark[] };
export type Inline = Text | { type: "hardBreak" };
export type Paragraph = { type: "paragraph"; content?: Inline[] };
export interface Item { type: "listItem"; content: Block[] }
export interface Task { type: "taskItem"; content: Block[] }
export interface Cell { type: "tableCell" | "tableHeader"; content: Block[] }
export interface Row { type: "tableRow"; content: Cell[] }
export type Block =
  | Paragraph
  | { type: "heading"; content?: Inline[] }
  | { type: "bulletList"; content: Item[] }
  | { type: "orderedList"; content: Item[] }
  | { type: "taskList"; content: Task[] }
  | { type: "codeBlock"; content?: Text[] }
  | { type: "image"; attrs: { id: string; alt: string; width: number; height: number } }
  | { type: "callout"; attrs: { kind: "careful" | "need" }; content: Block[] }
  | { type: "table"; content: Row[] };
export type Doc = { type: "doc"; v: typeof FORMAT; content: Block[] };
export type AnyNode = Doc | Block | Item | Task | Row | Cell | Inline;

export const LIMITS = { depth: 24, nodes: 20_000, characters: 200_000, href: 2_000, alt: 300, columns: 20, rows: 200 };

/** `why` is a code for a text in two languages, `where` is the place: "content.3.attrs.href". */
export class Refused extends Error {
  why: string;
  where: string;
  constructor(why: string, where: string) {
    super(`${why} at ${where || "the top"}`);
    this.why = why;
    this.where = where;
  }
}

/** Characters nobody sees: control characters, and those that turn the reading direction (they can hide what a command really does). */
const INVISIBLE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069\ufffe\uffff]/g;
const clean = (text: string) => text.replace(/\p{Surrogate}/gu, "\ufffd").replace(/\r\n?/g, "\n").replace(INVISIBLE, "");
/** In a command every character counts. A space that is not an ordinary one, or a character without width, comes along from a web page or from Word: nobody sees it, and the command does not work. */
const cleanCommand = (text: string) => clean(text).replace(/\u00a0/g, " ").replace(/[\u00ad\u200b\u2060\ufeff]/g, "");

const SCHEMES = new Set(["http:", "https:", "mailto:", "tel:"]);
/**
 * The address as a browser would read it, or null when it may not be in an article. Also used when showing.
 * An address with a password in it is refused: secrets do not belong in an article.
 */
export function safeHref(href: unknown): string | null {
  if (typeof href !== "string" || href.length > LIMITS.href) return null;
  // Within Rond. Not "//host" and not "/\host": those go somewhere else.
  if (/^\/(?![/\\])[^\s\\]*$/.test(href)) return href;
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  // The browser writes an "é" as six characters: what goes in has to fit when it comes out too.
  return SCHEMES.has(url.protocol) && !url.username && !url.password && url.href.length <= LIMITS.href ? url.href : null;
}

type Attr = (value: unknown) => unknown;
const oneOf = (...allowed: unknown[]): Attr => (v) => (allowed.includes(v) ? v : undefined);
const whole = (min: number, max: number): Attr => (v) => (Number.isInteger(v) && (v as number) >= min && (v as number) <= max ? v : undefined);
const line = (max: number): Attr => (v) => (typeof v === "string" && v.length <= max ? clean(v).replace(/\s+/g, " ").trim() : undefined);
const pattern = (p: RegExp): Attr => (v) => (typeof v === "string" && p.test(v) ? v : undefined);

export const ATTACHMENT_ID = /^[0-9a-f]{32}$/;
const INLINE = ["text", "hardBreak"];
const PLAIN = ["paragraph", "bulletList", "orderedList", "taskList", "codeBlock", "image"];
const BLOCKS = ["heading", "callout", "table", ...PLAIN];
/** `first`: what it has to begin with. `min`: how many there have to be at least. */
type Spec = { content?: readonly string[]; min?: number; first?: string; attrs?: Record<string, Attr>; marks?: false };
const cell: Spec = { content: PLAIN, min: 1 };

/** The short list. What is not in here does not get in. */
export const SPEC: ReadonlyMap<string, Spec> = new Map(Object.entries<Spec>({
  doc: { content: BLOCKS, min: 1 },
  paragraph: { content: INLINE },
  heading: { content: INLINE },
  bulletList: { content: ["listItem"], min: 1 },
  orderedList: { content: ["listItem"], min: 1 },
  listItem: { content: PLAIN, min: 1, first: "paragraph" },
  taskList: { content: ["taskItem"], min: 1 },
  taskItem: { content: PLAIN, min: 1, first: "paragraph" },
  codeBlock: { content: ["text"], marks: false },
  image: { attrs: { id: pattern(ATTACHMENT_ID), alt: line(LIMITS.alt), width: whole(1, 20_000), height: whole(1, 20_000) } },
  callout: { content: PLAIN, min: 1, attrs: { kind: oneOf("careful", "need") } },
  table: { content: ["tableRow"], min: 1 },
  tableRow: { content: ["tableCell", "tableHeader"], min: 1 },
  tableCell: cell,
  tableHeader: cell,
  hardBreak: {},
}));
/** For the editor, when it reads pasted HTML: the value if the check would take it, else undefined. */
export const takes = (block: string, name: string, value: unknown) => SPEC.get(block)?.attrs?.[name]?.(value);
/** Always in this order, so that the same text is always the same JSON. */
const MARKS = ["link", "bold", "code"] as const;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * Reads an article that came from outside. It never passes on what came in: it builds a new article out of what it
 * knows, and refuses the rest. So a mistake in here leaves something out; it cannot let something through.
 */
export function readDoc(input: unknown): Doc {
  let nodes = 0;
  let characters = 0;

  const only = (record: Record<string, unknown>, known: readonly string[], where: string) => {
    for (const key of Object.keys(record)) if (!known.includes(key)) throw new Refused("unknown_field", `${where}.${key.slice(0, 40)}`);
  };

  function readAttrs(value: unknown, spec: Record<string, Attr>, where: string) {
    if (!isRecord(value)) throw new Refused("wrong_type", where);
    only(value, Object.keys(spec), where);
    const attrs: Record<string, unknown> = {};
    for (const [name, read] of Object.entries(spec)) {
      const read_ = read(Object.hasOwn(value, name) ? value[name] : undefined);
      if (read_ === undefined) throw new Refused("wrong_value", `${where}.${name}`);
      attrs[name] = read_;
    }
    return attrs;
  }

  function readMarks(value: unknown, where: string): Mark[] {
    if (!Array.isArray(value) || value.length > MARKS.length) throw new Refused("wrong_type", where);
    const found = new Map<string, Mark>();
    value.forEach((mark: unknown, i) => {
      const at = `${where}.${i}`;
      if (!isRecord(mark)) throw new Refused("wrong_type", at);
      const { type } = mark;
      if (!MARKS.includes(type as "bold") || found.has(type as string)) throw new Refused("unknown_mark", at);
      if (type === "link") {
        only(mark, ["type", "attrs"], at);
        if (!isRecord(mark.attrs)) throw new Refused("wrong_type", `${at}.attrs`);
        only(mark.attrs, ["href"], `${at}.attrs`);
        const href = safeHref(mark.attrs.href);
        if (!href) throw new Refused("link_not_allowed", `${at}.attrs.href`);
        found.set(type, { type, attrs: { href } });
      } else {
        only(mark, ["type"], at);
        found.set(type as string, { type: type as "bold" });
      }
    });
    return MARKS.flatMap((type) => found.get(type) ?? []);
  }

  function readText(node: Record<string, unknown>, where: string, marked: boolean): Text | null {
    only(node, ["type", "text", "marks"], where);
    if (typeof node.text !== "string") throw new Refused("wrong_type", `${where}.text`);
    if ((characters += node.text.length) > LIMITS.characters) throw new Refused("too_long", where);
    const marks = node.marks === undefined ? [] : readMarks(node.marks, `${where}.marks`);
    if (marks.length && !marked) throw new Refused("unknown_mark", `${where}.marks`);
    const text = marked ? clean(node.text) : cleanCommand(node.text);
    // The editor cannot open an article with an empty piece of text in it.
    return text ? { type: "text", text, ...(marks.length > 0 && { marks }) } : null;
  }

  function readNode(node: unknown, allowed: readonly string[], where: string, depth: number, marked: boolean): AnyNode | null {
    if (!isRecord(node)) throw new Refused("wrong_type", where);
    if (++nodes > LIMITS.nodes) throw new Refused("too_long", where);
    if (depth > LIMITS.depth) throw new Refused("too_deep", where.slice(0, 80));
    const { type } = node;
    if (typeof type !== "string" || !allowed.includes(type)) throw new Refused("unknown_block", where);
    if (type === "text") return readText(node, where, marked);
    if (type === "hardBreak") {
      // A line break within bold text is bold too in the editor. That says nothing: it is checked, and left out.
      only(node, ["type", "marks"], where);
      if (node.marks !== undefined) readMarks(node.marks, `${where}.marks`);
      return { type };
    }
    const spec = SPEC.get(type)!;
    only(node, ["type", ...(spec.attrs ? ["attrs"] : []), ...(spec.content ? ["content"] : []), ...(type === "doc" ? ["v"] : [])], where);
    const attrs = spec.attrs && { attrs: readAttrs(node.attrs, spec.attrs, `${where}.attrs`) };
    if (!spec.content) return { type, ...attrs } as AnyNode;

    const given = node.content ?? [];
    if (!Array.isArray(given)) throw new Refused("wrong_type", `${where}.content`);
    if (given.length < (spec.min ?? 0)) throw new Refused("empty", where);
    if ((type === "table" && given.length > LIMITS.rows) || (type === "tableRow" && given.length > LIMITS.columns)) throw new Refused("table_too_large", where);
    const content: AnyNode[] = [];
    for (let i = 0; i < given.length; i++) {
      const child = readNode(given[i], i === 0 && spec.first ? [spec.first] : spec.content, `${where}${where && "."}content.${i}`, depth + 1, spec.marks !== false);
      if (!child) continue;
      const last = content.at(-1);
      // Pieces with the same marks are one piece.
      if (child.type === "text" && last?.type === "text" && JSON.stringify(child.marks) === JSON.stringify(last.marks)) last.text += child.text;
      else content.push(child);
    }
    return { type, ...(type === "doc" && { v: FORMAT }), ...attrs, ...((content.length > 0 || spec.min) && { content }) } as AnyNode;
  }

  if (isRecord(input) && input.v !== undefined && input.v !== FORMAT) throw new Refused("unknown_version", "v");
  return readNode(input, ["doc"], "", 0, true) as Doc;
}

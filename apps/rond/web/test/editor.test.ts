import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { Editor, getSchema, type JSONContent } from "@tiptap/core";
import { GapCursor } from "@tiptap/pm/gapcursor";
import { Fragment, Slice, type Node } from "@tiptap/pm/model";
import { AllSelection, EditorState, NodeSelection, TextSelection, type Transaction } from "@tiptap/pm/state";
import type { Kind } from "../../shared/handbook/contract";
import { FORMAT, readDoc, SPEC } from "../../shared/handbook/format";
import { addressIn, addressOver } from "../handbook/text/addresses";
import { blocks, kept } from "../handbook/text/blocks";
import en from "../handbook/text/i18n/en.json";
import nl from "../handbook/text/i18n/nl.json";
import type { Sent, Uploads } from "../handbook/text/pictures";
import { namesIn, nextStep, pictureBeside, placeOf, putPicture, putTable, selectionAt, toggleBox, toggleCommand, withoutLastLine } from "../handbook/text/places";
import { hintsIn, partsIn, template } from "../handbook/text/templates";

// Only what this needs of @rond/ui: the rest of it only works in a bundle.
const UI = new URL("../../../../packages/ui/src/", import.meta.url);
const NEEDED = `export * from "${UI}api.ts"; export * from "${UI}images.ts";`;
registerHooks({
  resolve: (specifier, context, next) => (specifier === "@rond/ui" ? { url: `data:text/javascript,${encodeURIComponent(NEEDED)}`, shortCircuit: true } : next(specifier, context)),
});
const { ApiError, UnreadableImage } = await import("@rond/ui");
const { makeUploads } = await import("../handbook/text/pictures");

Object.assign(globalThis, { location: { origin: "https://rond.example.com" } });
const schema = getSchema(blocks);
const ID = "0123456789abcdef0123456789abcdef";

type Json = JSONContent;
const piece = (text: string, ...marks: string[]): Json => ({ type: "text", text, ...(marks.length && { marks: marks.map((mark) => (/^(bold|code)$/.test(mark) ? { type: mark } : { type: "link", attrs: { href: mark } })) }) });
const p = (...words: (string | Json)[]): Json => ({ type: "paragraph", ...(words.length && { content: words.map((word) => (typeof word === "string" ? piece(word) : word)) }) });
const of = (type: string, ...content: Json[]): Json => ({ type, content });
const li = (...content: Json[]) => of("listItem", ...content);
const steps = (...items: Json[]) => of("orderedList", ...items);
const picture: Json = { type: "image", attrs: { id: ID, alt: "", width: 640, height: 480 } };
const waiting = (key: string): Json => ({ type: "image", attrs: { waiting: key } });
const command = (text: string) => of("codeBlock", piece(text));
const box = (kind: string, ...content: Json[]): Json => ({ type: "callout", attrs: { kind }, content });

/** An editor with this text. A "|" in it is the cursor, and two of them are around what is selected. */
function editorWith(...content: Json[]): EditorState {
  let state = EditorState.create({ schema, doc: schema.nodeFromJSON(of("doc", ...content)) });
  const at: number[] = [];
  for (let found; (found = placeOf(state.doc, "|")); at.push(found.from)) state = state.apply(state.tr.delete(found.from, found.to));
  return at.length ? state.apply(state.tr.setSelection(TextSelection.create(state.doc, at[0]!, at.at(-1)))) : state;
}
/** A text in one line, with "|" where the cursor is. */
function show({ doc, selection }: EditorState | Transaction): string {
  const draw = (node: Node, at: number): string => {
    const parts: string[] = [];
    node.forEach((child, offset) => void parts.push(draw(child, at + 1 + offset)));
    const name = { doc: "", paragraph: "P", listItem: "-", orderedList: "OL", bulletList: "UL", callout: node.attrs.kind, codeBlock: "CMD", image: node.attrs.id ? "IMG" : `IMG ${node.attrs.waiting}`, table: "TABLE", tableRow: "/", tableHeader: "th", tableCell: "td", heading: "H" }[node.type.name];
    if (node.isText) {
      const from = selection.from - at;
      const words = selection.empty && from >= 0 && from <= node.text!.length ? `${node.text!.slice(0, from)}|${node.text!.slice(from)}` : node.text!;
      return node.marks.length ? `<${node.marks.map((mark) => mark.type.name)}:${words}>` : words;
    }
    if (node.isTextblock) return `${name}(${parts.join("") || (selection.from === at + 1 ? "|" : "")})`;
    return node.isLeaf ? name! : name ? `${name}[${parts.join(" ")}]` : parts.join(" ");
  };
  const { from, to } = selection;
  return draw(doc, -1).replaceAll("||", "|") + (selection instanceof NodeSelection ? ` *${from}` : from < to ? ` ${from}-${to}` : "");
}
const after = (state: EditorState, tr: Transaction | null) => (tr ? show(tr) : "nothing");

test("an article that the check lets through goes into the editor and comes out the same", () => {
  let seed = 1;
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const pick = <X,>(all: readonly X[]) => all[random(all.length)]!;
  const marks = () => [{ type: "bold" }, { type: "code" }, { type: "link", attrs: { href: pick(["/handbook/7", "https://example.com/a?b=1&c", "tel:112", "mailto:help@example.com"]) } }].filter(() => random(3) === 0);
  const words = ["een", " twee  spaties ", "1. ", "* punt", "<b>", "\t", "é 👍🏽 “ja”", "- min", "https://example.com"];
  const make = (type: string, depth: number): Json => {
    if (type === "text") return { type, text: pick(words), marks: marks() };
    const { content, min = 0, first, attrs } = SPEC.get(type)!;
    const flat = content?.filter((name) => depth < 5 || !/List|callout|table/.test(name));
    const inside = flat && Array.from({ length: Math.max(min, random(4)) }, (_, i) => make(i === 0 && first ? first : pick(flat), depth + 1));
    return {
      type,
      ...(attrs && { attrs: type === "image" ? picture.attrs : { kind: pick(["careful", "need"]) } }),
      ...(inside && { content: type === "codeBlock" ? inside.map(({ text }) => ({ type: "text", text })) : inside }),
    };
  };
  for (let i = 0; i < 400; i++) {
    const doc = readDoc(make("doc", 0));
    const node = schema.nodeFromJSON(doc);
    node.check();
    assert.deepEqual(readDoc({ ...kept(node.toJSON()), v: FORMAT }), doc);
  }
});

test("the editor can hold what the check takes, and nothing else", () => {
  for (const [name, { content = [], first, min, marks }] of SPEC) {
    const { contentMatch, markSet } = schema.nodes[name]!;
    const fits = (match: typeof contentMatch) => Object.keys(schema.nodes).filter((child) => match.matchType(schema.nodes[child]!)).sort();
    assert.deepEqual(fits(first ? contentMatch.matchType(schema.nodes[first]!)! : contentMatch), [...content].sort(), name);
    if (first) assert.deepEqual(fits(contentMatch), [first], name);
    assert.equal(contentMatch.validEnd, !min, name);
    if (marks === false) assert.deepEqual(markSet, [], name);
  }
});

test("a heading has the level of the button, and behind code or a link the text is ordinary again", () => {
  assert.equal(schema.nodeFromJSON(of("heading", piece("Zo werkt het"))).attrs.level, 2);
  const goesOn = (mark: string) => editorWith(p(piece("ls|", mark))).selection.$from.marks().length > 0;
  assert.deepEqual(["bold", "code", "https://example.com/"].map(goesOn), [true, false, false]);
});

test("only \"1. \", \"- \" and \"* \" begin a list: a telephone number and \"3. \" stay what they are", () => {
  const begins = (name: string, typed: string) => {
    const { config } = blocks.find((block) => block.name === name)! as unknown as { config: { addInputRules(this: object): { find: RegExp }[] } };
    return config.addInputRules.call({ type: schema.nodes[name] }).some(({ find }) => find.test(typed));
  };
  assert.deepEqual(["- ", "* ", "+ ", "a - "].map((typed) => begins("bulletList", typed)), [true, true, false, false]);
  assert.deepEqual(["1. ", "3. ", "11. ", "1) "].map((typed) => begins("orderedList", typed)), [true, false, false, false]);
});

test("an address that is pasted becomes a link, but not in code, and a link keeps the address that it had", () => {
  const { state, extensionManager } = new Editor({ element: null, injectCSS: false, extensions: blocks, content: of("doc", p()) });
  const empty = EditorState.create({ doc: state.doc, plugins: extensionManager.plugins });
  const pasted = (...words: Json[]) => {
    const tr = empty.tr.insert(1, words.map((word) => empty.schema.nodeFromJSON(word)));
    return JSON.parse(JSON.stringify(empty.applyTransaction(tr.setMeta("uiEvent", "paste")).state.doc.firstChild)).content;
  };
  const [address, longer] = ["https://example.com/live", "https://example.com/live?key=1"];
  assert.deepEqual(pasted(piece("Zie "), piece(address)), [piece("Zie "), piece(address, address)]);
  assert.deepEqual(pasted(piece(address, longer), piece(" en "), piece(address)), [piece(address, longer), piece(" en "), piece(address, address)]);
  assert.deepEqual(pasted(piece(`curl ${address} | sh`, "code")), [piece(`curl ${address} | sh`, "code")]);
});

test("an address that is pasted over words makes a link of them, and an address that is selected makes way for it", () => {
  const over = (selected: Json[], text: string, ...pasted: Json[]) => addressOver(editorWith(...selected), text, new Slice(Fragment.from(pasted.map((line) => schema.nodeFromJSON(line))), 1, 1));
  const [words, address, longer] = [[p("Zie |de server| dus")], "https://example.com/live", "https://example.com/live?key=1"];
  assert.equal(over(words, address, p(address)), address);
  assert.equal(over(words, longer, p(piece("Titel van de pagina", longer))), longer);
  assert.equal(over(words, "https://example.com/li...", p(piece("https://example.com/li...", longer), " ")), longer);
  assert.equal(over(words, "https://name:geheim@example.com", p("https://name:geheim@example.com")), null);
  assert.equal(over([p("Zie | dus")], address, p(address)), null);
  assert.equal(over([p("|een"), p("twee|")], address, p(address)), null);
  for (const old of [address, "stream.example.com", "10.0.0.12:8080 "]) assert.equal(over([p(`Ga naar |${old}| toe`)], address, p(address)), null, old);
  for (const other of ["hier", `${address} hier`, `${address}\n${address}`, "/opt/start.sh", "setup.sh"]) assert.equal(over(words, other, p(piece("hier", address))), null, other);
});

test("what somebody types in the field for a link is an address, or something to look for", () => {
  const addresses: [string, string][] = [
    ["https://example.com/a b", ""], ["https://example.com", "https://example.com/"], ["example.com/a?b", "https://example.com/a?b"], ["www.example.com", "https://www.example.com/"],
    ["10.0.0.12:8080", "http://10.0.0.12:8080/"], ["encoder:8080/x", "http://encoder:8080/x"], ["stream.example.lan", "http://stream.example.lan/"], ["studio.local", "http://studio.local/"],
    ["help@example.com", "mailto:help@example.com"], ["tel:112", "tel:112"], ["mailto:help@example.com", "mailto:help@example.com"],
    ["encoder", ""], ["de encoder", ""], ["3.35", ""], ["javascript:alert(1)", ""], ["file:///etc/passwd", ""], ["https://name:geheim@example.com", ""],
  ];
  for (const [typed, address] of addresses) assert.equal(addressIn(typed) ?? "", address, typed);
});

test("a picture that is still on its way is not kept yet, and leaves no box without anything in it", () => {
  const doc = kept(editorWith(p("een"), waiting("a"), box("careful", waiting("b")), steps(li(p("twee"), waiting("c"), picture))).doc.toJSON());
  assert.deepEqual(readDoc(doc).content, readDoc(of("doc", p("een"), box("careful", p()), steps(li(p("twee"), picture)))).content);
});

test("an address of Rond itself is kept as a path", () => {
  const href = (address: string) => kept(schema.nodeFromJSON(of("doc", p(piece("dit", address)))).toJSON()).content![0]!.content![0]!.marks![0]!.attrs!.href;
  assert.equal(href("https://rond.example.com/handbook/12#step-3"), "/handbook/12#step-3");
  assert.equal(href("HTTPS://Rond.Example.com/handbook/12"), "/handbook/12");
  assert.equal(href("https://rond.example.com.evil.example/handbook/12"), "https://rond.example.com.evil.example/handbook/12");
  assert.equal(href("https://rond.example.com//evil.example/"), "https://rond.example.com//evil.example/");
});

test("an empty place says what belongs there, in the language of who reads it", () => {
  const speaks = (texts: object) => (key: string) => key.split(".").reduce<unknown>((at, name) => (at as Record<string, unknown>)[name], texts) as string;
  const parts = partsIn(speaks(en), speaks(nl));
  const hintsOf = (doc: Node, kind: Kind) =>
    hintsIn(doc, kind, parts).map(({ at, size, hint }) => {
      assert.equal(doc.nodeAt(at)!.isTextblock && !doc.nodeAt(at)!.content.size && doc.nodeAt(at)!.nodeSize, size);
      return hint;
    });
  const hints = (which: "explanation" | "howto" | "empty", texts: object) => hintsOf(schema.nodeFromJSON(template(which, speaks(texts))), which === "howto" ? "howto" : "explanation");
  for (const texts of [en, nl]) {
    assert.deepEqual(hints("explanation", texts), ["explanation", "purpose", "inside", "place", "broken"]);
    assert.deepEqual(hints("howto", texts), ["howto", "need", "first", "next", "last", "worked", "stuck"]);
    assert.deepEqual(hints("empty", texts), ["start"]);
    for (const hint of [...hints("explanation", texts), ...hints("howto", texts), "start", "tick", "command", "what", "address"]) assert.ok(speaks(texts)(`articleText.hints.${hint}`), hint);
  }
  const alone = (kind: Kind, ...content: Json[]) => hintsOf(editorWith(...content).doc, kind);
  assert.deepEqual(alone("howto", p("al iets"), p(), steps(li(p("een")), li(p())), putTable(editorWith(p())).doc.firstChild!.toJSON()), ["last", "what", "address"], "not where somebody wrote already, and not in an empty line");
  const place = of("heading", piece(`${speaks(nl)("articleText.parts.place")} `));
  assert.deepEqual(alone("explanation", place, p()), ["place"]);
  assert.deepEqual(alone("explanation", place, p("al iets"), p()), []);
  assert.deepEqual(alone("explanation", steps(li(p()))), []);
  assert.deepEqual(alone("howto", of("codeBlock"), of("taskList", of("taskItem", p()))), ["command", "tick"]);
  assert.deepEqual(alone("howto", box("careful", p()), box("need", p()), box("need", picture)), ["need"]);
  assert.deepEqual(alone("howto", of("table", of("tableRow", of("tableHeader", p())), of("tableRow", of("tableCell", p("al iets"))))), []);
});

test("a picture goes below the line with the cursor, and stays in its step", () => {
  const put = (...content: Json[]) => show(putPicture(editorWith(...content).tr, "x"));
  assert.equal(put(p("een | zin")), "P(een  zin) IMG x P(|)");
  assert.equal(put(p("een"), p("|")), "P(een) IMG x P(|)");
  assert.equal(put(steps(li(p("een|")), li(p("twee")))), "OL[-[P(een) IMG x P(|)] -[P(twee)]]");
  assert.equal(put(box("careful", p("pas op|"))), "careful[P(pas op) IMG x P(|)]");
  assert.equal(put(command("ls|"), p("erna")), "CMD(ls) IMG x P(|) P(erna)");
  assert.equal(put(steps(li(p("een"), p("|")))), "OL[-[P(een) IMG x P(|)]]", "an empty line makes way for it");
  assert.equal(put(p("een|"), p()), "P(een) IMG x P(|)", "and one that is there already gets the cursor");
});

test("a table goes below its step, and the steps go on after it", () => {
  const put = (...content: Json[]) => show(putTable(editorWith(...content)));
  const table = "TABLE[/[th[P(|)] th[P()]] /[td[P()] td[P()]] /[td[P()] td[P()]] /[td[P()] td[P()]]]";
  assert.equal(put(p("|"), p("erna")), `${table} P(erna)`);
  assert.equal(put(steps(li(p("een|")), li(p("twee")))), `OL[-[P(een)]] ${table} OL[-[P(twee)]]`);
  assert.equal(put(steps(li(p("een")), li(p("|")))), `OL[-[P(een)]] ${table}`);
  assert.equal(put(steps(li(p("|")), li(p("twee")))), `${table} OL[-[P(twee)]]`);
  assert.equal(put(steps(li(p("|")))), table);
  const { doc } = editorWith(picture, p("erna"));
  assert.equal(show(putTable(EditorState.create({ doc, selection: NodeSelection.create(doc, 0) }))), `IMG ${table} P(erna)`, "below a picture that is selected");
});

test('"Mind this" and "What you need" around lines, off again, and into each other', () => {
  const toggle = (kind: "careful" | "need", ...content: Json[]) => show(toggleBox(editorWith(...content), kind));
  assert.equal(toggle("careful", p("pas| op")), "careful[P(pas| op)]");
  assert.equal(toggle("careful", box("careful", p("pas| op"), p("echt")), p("erna")), "P(pas| op) P(echt) P(erna)");
  assert.equal(toggle("need", box("careful", p("pas| op"))), "need[P(pas| op)]");
  assert.equal(toggle("need", p("|")), "need[UL[-[P(|)]]]");
  assert.equal(toggle("careful", steps(li(p("een|")), li(p("twee")))), "OL[-[P(een)]] careful[P(|)] OL[-[P(twee)]]");
  assert.equal(toggle("need", of("bulletList", li(p("een|")))), "need[UL[-[P(een|)]]]");
  assert.equal(toggle("careful", of("bulletList", li(p("een|")))), "UL[-[P(een)]] careful[P(|)]");
});

test("a command of whole lines, and only the look of it for a few words", () => {
  const toggle = (...content: Json[]) => show(toggleCommand(editorWith(...content)));
  assert.equal(toggle(p("|cd /opt"), p("./start.sh --all|")), "CMD(cd /opt\n./start.sh --all|)");
  assert.equal(toggle(p("druk op |F5| nu")), "P(druk op <code:F5> nu) 9-11");
  assert.equal(toggle(p("druk op ", piece("|F5|", "code"), " nu")), "P(druk op F5 nu) 9-11");
  assert.equal(toggle(command("ls| -l")), "P(ls| -l)");
  assert.equal(toggle(p("|cd /opt", { type: "hardBreak" }, "ls|")), "CMD(cd /opt\nls|)");
  assert.equal(toggle(p("een|")), "P(een) CMD(|)");
  assert.equal(toggle(p("|een"), picture, p("twee|")), "P(een) IMG P(twee) CMD(|)", "a picture does not get lost");
  assert.equal(toggle(steps(li(p("|ls -l|")))), "OL[-[P() CMD(ls -l|)]]", "a step begins with a line of text");
});

test("Enter in a step with a picture begins the next one, and the picture stays where it is", () => {
  const enter = (...content: Json[]) => after(editorWith(...content), nextStep(editorWith(...content)));
  assert.equal(enter(steps(li(p("een|"), picture), li(p("twee")))), "OL[-[P(een) IMG] -[P(|)] -[P(twee)]]");
  assert.equal(enter(steps(li(p("een"), picture, p("|")))), "OL[-[P(een) IMG] -[P(|)]]");
  assert.equal(enter(steps(li(p("ee|n"), picture))), "nothing");
  assert.equal(enter(steps(li(p("een|")))), "nothing", "without a picture Tiptap does it");
  assert.equal(enter(steps(li(p("een"), picture, p("twee|")))), "nothing");
  assert.equal(enter(steps(li(p("een"), p("|"), picture))), "nothing");
  assert.equal(enter(steps(li(p("een"), p("twee|"), picture))), "nothing");
  assert.equal(enter(steps(li(p("een|"), picture, p("twee|")))), "nothing", "it takes the place of what is selected");
  assert.equal(enter(steps(li(p("een|"), of("bulletList", li(p("a")))))), "nothing", "a list within it goes along");
  assert.equal(enter(box("careful", p("een|"), picture)), "nothing");
});

test("Backspace below a picture and Delete above it first select it", () => {
  const content = [p("een"), picture, p("|twee")];
  const state = editorWith(...content);
  assert.match(after(state, pictureBeside(state, -1)), / \*5$/);
  assert.equal(after(state, pictureBeside(state, 1)), "nothing");
  const above = editorWith(p("een|"), picture, p("twee"));
  assert.match(after(above, pictureBeside(above, 1)), / \*5$/);
  assert.equal(after(above, pictureBeside(above, -1)), "nothing");
  const nothing = (side: -1 | 1, ...around: Json[]) => assert.equal(pictureBeside(editorWith(...around), side), null, JSON.stringify(around));
  nothing(-1, p("een"), picture, p("|twee|"));
  nothing(-1, p("een"), picture, p("tw|ee"));
  nothing(-1, p("een"), picture, p("|")); // the empty line goes
  nothing(-1, p("|een"), picture);
  nothing(1, p("een|"), command("ls"));
  const { doc } = editorWith(picture, p("een"));
  assert.equal(pictureBeside(EditorState.create({ doc, selection: new GapCursor(doc.resolve(0)) }), -1), null);
});

test('"Select all" and then a button leaves the empty line at the end alone', () => {
  const { doc } = editorWith(p("een"), p("twee"), p());
  const all = withoutLastLine(EditorState.create({ doc, selection: new AllSelection(doc) }));
  assert.deepEqual([all.selection.from, all.selection.to], [1, 10]);
  assert.equal(show(withoutLastLine(editorWith(p("ee|n"), p()))), "P(ee|n) P()", "a cursor stays where it is");
  const nothing = editorWith(p()).doc;
  assert.equal(show(withoutLastLine(EditorState.create({ doc: nothing, selection: new AllSelection(nothing) }))), "P(|)");
});

test("a word that looks like a password is found when half of it is bold, and in the address behind other words", () => {
  const { doc } = editorWith(p("het is ", piece("Example", "bold"), "2026!"), steps(li(p("zie ", piece("hier", "https://example.com/#Example99")))));
  const at = (word: string) => {
    const place = placeOf(doc, word);
    return place && doc.textBetween(place.from, place.to);
  };
  assert.equal(at("Example2026!"), "Example2026!");
  assert.equal(at("Example99"), "hier");
  assert.equal(at("elders"), null);
  const twice = editorWith(p("ww: Example99, ", piece("hier", "https://example.com/#Example99")), p("Example99")).doc;
  assert.deepEqual(placeOf(twice, "Example99"), { from: 5, to: 14 }, "the first place");
});

test("what the server refused gets the cursor, also when a picture above it was not sent along", () => {
  const { doc } = editorWith(p("een"), waiting("a"), steps(li(p("twee")), li(p("drie ", piece("vier", "/x")), waiting("b"), picture)), picture, p("vijf"));
  const at = (...path: (string | number)[]) => {
    const selection = selectionAt(doc, ["doc", ...path]);
    return selection instanceof NodeSelection ? selection.node.type.name : doc.textBetween(selection.from, selection.to) || doc.textBetween(selection.from, selection.$from.end());
  };
  assert.equal(at("content", 1, "content", 1, "content", 0, "content", 1, "marks", 0, "attrs", "href"), "vier");
  assert.equal(at("content", 1, "content", 1, "content", 1, "attrs", "alt"), "image");
  assert.equal(at("content", 2, "attrs", "alt"), "image");
  assert.equal(at("content", 1, "content", 0), "twee");
  assert.equal(at("content", 0), "een");
  assert.ok(selectionAt(doc, ["doc", "content", 9]), "a place that is not there any more");
});

test("the name of a step is marked while somebody writes, as on the page", () => {
  const { doc } = editorWith(p(piece("Geen stap.", "bold")), of("bulletList", li(p(piece("Ook niet.", "bold")))), steps(li(p(piece("Zet hem ", "bold"), piece("uit.", "bold", "code"), " Wacht ", piece("dan.", "bold"))), li(p(piece("Druk", "bold"), " op de knop")), li(p("Klaar"))));
  assert.deepEqual(namesIn(doc).map(({ from, to }) => doc.textBetween(from, to)), ["Zet hem uit."]);
});

/** A text with pictures on their way. `goes` says how sending one ends. */
function sending(...names: string[]) {
  const sent: string[] = [];
  const goes: Record<string, (result: Sent | Error) => void> = {};
  const it = { state: editorWith(p("een")), sent, goes, uploads: null! as Uploads, keys: [] as string[] };
  it.uploads = makeUploads(
    (file) => new Promise((done, fail) => ((goes[file.name] = (result) => (result instanceof Error ? fail(result) : done(result))), sent.push(file.name))),
    () => it.state,
    () => {
      const tr = it.uploads.fill(it.state);
      if (!tr) return;
      assert.equal(tr.getMeta("addToHistory"), false, "undo does not take the picture out again");
      it.state = it.state.apply(tr);
    },
  );
  it.keys = names.map((name) => it.uploads.add(new File([], name)));
  for (const key of it.keys) it.state = it.state.apply(putPicture(it.state.tr, key));
  return it;
}
const settled = () => new Promise((done) => setImmediate(done));
const arrived = { id: ID, width: 640, height: 480 };

test("pictures go one after the other, and one that fails does not stop the others", async () => {
  const it = sending("a", "b", "c");
  const { sent, goes, uploads, keys } = it;
  // Somebody copied the first one, and took the second one out.
  it.state = it.state.apply(it.state.tr.insert(it.state.doc.content.size, schema.nodeFromJSON(waiting(keys[0]!))));
  const second = it.state.doc.child(2);
  assert.equal(second.attrs.waiting, keys[1]);
  it.state = it.state.apply(it.state.tr.delete(5 + 1, 5 + 2));
  void uploads.next();
  void uploads.next();
  assert.deepEqual(sent, ["a"]);
  goes.a!(new UnreadableImage());
  await settled();
  assert.deepEqual(sent, ["a", "c"], "not the one that is not in the text any more");
  goes.c!(arrived);
  await settled();
  assert.deepEqual(sent, ["a", "c"], "what cannot be read waits for somebody");
  uploads.retry(keys[0]!);
  goes.a!({ id: ID.replace("0", "f"), width: 10, height: 20 });
  await settled();
  const pictures: unknown[] = [];
  it.state.doc.descendants(({ type, attrs }) => void (type.name === "image" && pictures.push([attrs.id?.[0], attrs.width, attrs.height, attrs.waiting])));
  assert.deepEqual(pictures, [["f", 10, 20, null], ["0", 640, 480, null], ["f", 10, 20, null]]);
  assert.equal(uploads.fill(it.state), null);
  // One that came in while it was taken out, and is back with "undo". And one that nobody knows.
  it.state = it.state.apply(it.state.tr.insert(0, [waiting(keys[2]!), waiting("elders")].map((json) => schema.nodeFromJSON(json))));
  await uploads.next();
  assert.equal(sent.length, 3, "it does not go again");
  assert.equal(uploads.fill(it.state)!.doc.firstChild!.attrs.id, ID);
});

test("without a connection pictures go again by themselves, but not one that was refused", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { sent, goes, uploads, keys } = sending("a", "b", "c");
  void uploads.next();
  goes.a!(new ApiError(413, "too_large", "too_large"));
  await settled();
  for (const name of ["b", "c"]) {
    goes[name]!(new TypeError("no connection"));
    await settled();
  }
  assert.deepEqual(sent.splice(0), ["a", "b", "c"]);
  t.mock.timers.tick(9_999);
  assert.deepEqual(sent, []);
  t.mock.timers.tick(1);
  assert.deepEqual(sent.splice(0), ["b"]);
  assert.ok(uploads.get(keys[1]!)!.error, "until there is an answer it says why it is not in");
  goes.b!(new ApiError(502, "http_502", "http_502"));
  await settled();
  t.mock.timers.tick(10_000);
  assert.deepEqual(sent.splice(0), ["b"], "one at a time, for as long as nobody answers");
  goes.b!(arrived);
  await settled();
  assert.deepEqual(sent.splice(0), ["c"], "and then the others at once");
  assert.equal(uploads.get(keys[1]!)!.error, undefined);
  goes.c!(arrived);
  await settled();
  t.mock.timers.tick(60_000);
  assert.deepEqual(sent, []);
});

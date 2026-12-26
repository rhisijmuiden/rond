/** What may be in an article (format.ts), the words and steps of it (text.ts), and the difference between two versions (diff.ts). */
import assert from "node:assert/strict";
import { test } from "node:test";
import { compare } from "../shared/handbook/diff.ts";
import { LIMITS, readDoc, Refused, safeHref, type Doc } from "../shared/handbook/format.ts";
import { headingsOf, imagesOf, nameOf, searchText, stepsOf, tidy, toText } from "../shared/handbook/text.ts";

const text = (text: unknown, ...marks: unknown[]) => ({ type: "text", text, ...(marks.length && { marks }) });
const bold = { type: "bold" };
const br = { type: "hardBreak" };
const link = (href: unknown) => ({ type: "link", attrs: { href } });
const p = (...content: unknown[]) => ({ type: "paragraph", ...(content.length && { content: content.map((c) => (typeof c === "string" ? text(c) : c)) }) });
const h = (words: string) => ({ type: "heading", ...(words && { content: [text(words)] }) });
const li = (...content: unknown[]) => ({ type: "listItem", content });
const ul = (...content: unknown[]) => ({ type: "bulletList", content });
const ol = (...content: unknown[]) => ({ type: "orderedList", content });
const ticks = (...content: unknown[]) => ({ type: "taskList", content: [{ type: "taskItem", content }] });
const box = (kind: unknown, ...content: unknown[]) => ({ type: "callout", attrs: { kind }, content });
const ID = "0123456789abcdef0123456789abcdef";
const image = (attrs = {}) => ({ type: "image", attrs: { id: ID, alt: "", width: 10, height: 10, ...attrs } });
const code = (...content: unknown[]) => ({ type: "codeBlock", content: content.map((c) => (typeof c === "string" ? text(c) : c)) });
const row = (...cells: unknown[]) => ({ type: "tableRow", content: cells.map((c) => ({ type: "tableCell", content: [c] })) });
const table = (...content: unknown[]) => ({ type: "table", content });
const raw = (...content: unknown[]) => ({ type: "doc", v: 1, content });
const doc = (...content: unknown[]) => readDoc(raw(...content));
const why = (input: unknown) => {
  try {
    readDoc(input);
  } catch (err) {
    if (err instanceof Refused) return `${err.why} ${err.where}`;
    throw err;
  }
  return "taken";
};

test("an address that runs something, or goes somewhere else than it seems, is refused", () => {
  const bad = [
    "javascript:alert(1)", "JaVaScRiPt:alert(1)", " javascript:alert(1)", "\u0001javascript:alert(1)", "java\tscript:alert(1)", "java\nscript:alert(1)", "javascript:https://example.com",
    "data:text/html,<script>alert(1)</script>", "vbscript:x", "blob:https://example.com/x", "file:///etc/passwd", "view-source:https://example.com", "about:blank", "ftp://example.com",
    "//example.com/x", "/\\example.com/x", "/\t/example.com", "\\\\server\\share", "example.com", "x", "", "#top", "https://", `https://example.com/${"a".repeat(LIMITS.href)}`, `/${"a".repeat(LIMITS.href)}`, `https://example.com/${"é".repeat(1500)}`, 5, null, {}, ["https://example.com"], true,
    // With a password or a name in it.
    "https://kim:geheim@example.com", "https://kim@example.com/", "https://:geheim@example.com/",
  ];
  for (const href of bad) {
    assert.equal(safeHref(href), null, String(href));
    assert.equal(why(raw(p("x"), p(text("x", link(href))))), "link_not_allowed content.1.content.0.marks.0.attrs.href", String(href));
  }
});

test("the same address is always the same text", () => {
  for (const [href, read] of [
    ["https://Status.example.com", "https://status.example.com/"], ["HTTP://10.0.0.12:8080/a b", "http://10.0.0.12:8080/a%20b"],
    // A letter that only looks like an e, and a character that turns the reading direction.
    ["https://\u0435xample.com", "https://xn--xample-2of.com/"], ["https://example.com/\u202egpj.exe", "https://example.com/%E2%80%AEgpj.exe"],
  ]) assert.equal(safeHref(href), read);
  for (const same of ["/handbook/12", "/handbook/12#part-3", "mailto:kim@example.com", "tel:+31201234567", "https://rota.example.com/#/week/9f3a"]) assert.equal(safeHref(same), same);
});

test("what is not on the list is refused, with the place", () => {
  const cases: [input: unknown, answer: string][] = [
    ...[null, 5, "doc", []].map((input): [unknown, string] => [input, "wrong_type "]),
    [{}, "unknown_block "],
    [{ type: "doc" }, "empty "],
    [raw(), "empty "],
    ...[2, "1", null].map((v): [unknown, string] => [{ ...raw(p()), v }, "unknown_version v"]),
    ...["iframe", "html", "constructor", "__proto__", "toString", "Paragraph", "doc", "text", "listItem", "tableRow", "reference", "blockquote", 5, null, ["paragraph"], { toString: "x" }].map((type): [unknown, string] => [raw(p(), { type, content: [] }), "unknown_block content.1"]),
    // A field that it does not know, also one that JavaScript has a meaning for.
    [raw(JSON.parse('{"type":"paragraph","__proto__":{"content":[]}}')), "unknown_field content.0.__proto__"],
    [raw({ ...p(), html: "<b>" }), "unknown_field content.0.html"],
    [raw(p({ ...text("x"), html: "<b>" })), "unknown_field content.0.content.0.html"],
    [raw(p({ ...br, text: "x" })), "unknown_field content.0.content.0.text"],
    [raw({ ...h("x"), attrs: { level: 2 } }), "unknown_field content.0.attrs"],
    [raw({ ...ol(li(p())), attrs: { start: 3 } }), "unknown_field content.0.attrs"],
    [raw({ type: "taskList", content: [{ type: "taskItem", attrs: { checked: true }, content: [p()] }] }), "unknown_field content.0.content.0.attrs"],
    [raw(table({ type: "tableRow", content: [{ type: "tableCell", attrs: { colspan: 2 }, content: [p()] }] })), "unknown_field content.0.content.0.content.0.attrs"],
    [raw({ ...image(), attrs: { ...image().attrs, src: "https://example.com/pixel" } }), "unknown_field content.0.attrs.src"],
    [raw(p(text("x", { ...bold, attrs: { style: 1 } }))), "unknown_field content.0.content.0.marks.0.attrs"],
    [raw(p(text("x", { ...link("https://example.com"), title: "x" }))), "unknown_field content.0.content.0.marks.0.title"],
    [raw(p(text("x", { type: "link", attrs: { href: "https://example.com", target: "_top" } }))), "unknown_field content.0.content.0.marks.0.attrs.target"],
    // Something else where words, a list or a mark belong.
    ...[5, ["x"], { toString: 1 }, undefined].map((words): [unknown, string] => [raw(p(text(words))), "wrong_type content.0.content.0.text"]),
    ...["words", { length: 1e9 }].map((content): [unknown, string] => [raw({ type: "paragraph", content }), "wrong_type content.0.content"]),
    ...["bold", { 0: bold }].map((marks): [unknown, string] => [raw(p({ ...text("x"), marks })), "wrong_type content.0.content.0.marks"]),
    [raw(p(text("x", null))), "wrong_type content.0.content.0.marks.0"],
    [raw(p(text("x", { type: "link" }))), "wrong_type content.0.content.0.marks.0.attrs"],
    ...["italic", "underline"].map((type): [unknown, string] => [raw(p(text("x", { type }))), "unknown_mark content.0.content.0.marks.0"]),
    [raw(p(text("x", bold, bold))), "unknown_mark content.0.content.0.marks.1"],
    [raw(p({ ...br, marks: [{ type: "italic" }] })), "unknown_mark content.0.content.0.marks.0"],
    // The right thing in the wrong place.
    [raw(code(text("x", bold))), "unknown_mark content.0.content.0.marks"],
    [raw(code(br)), "unknown_block content.0.content.0"],
    [raw(ul(p())), "unknown_block content.0.content.0"],
    [raw(ul(li(code("x")))), "unknown_block content.0.content.0.content.0"],
    [raw(ticks(code("x"))), "unknown_block content.0.content.0.content.0"],
    [raw(ul(li(p(), h("x")))), "unknown_block content.0.content.0.content.1"],
    [raw(box("careful", box("need", p()))), "unknown_block content.0.content.0"],
    [raw(table(row(table(row(p()))))), "unknown_block content.0.content.0.content.0.content.0"],
    ...[ul(), ol(), { type: "taskList", content: [] }, box("need"), table()].map((block): [unknown, string] => [raw(block), "empty content.0"]),
    ...[ul(li()), ticks(), table(row())].map((block): [unknown, string] => [raw(block), "empty content.0.content.0"]),
    [raw(table({ type: "tableRow", content: [{ type: "tableCell", content: [] }] })), "empty content.0.content.0.content.0"],
    ...["tip", 5, null, undefined].map((kind): [unknown, string] => [raw(box(kind, p())), "wrong_value content.0.attrs.kind"]),
    ...["../../auth/logout", "a/b", "", ID.toUpperCase(), `${ID}0`, `${ID}\n`, 'x" onerror="alert(1)', 7, null, [ID]].map((id): [unknown, string] => [raw(image({ id })), "wrong_value content.0.attrs.id"]),
    ...["x".repeat(LIMITS.alt + 1), 5, undefined].map((alt): [unknown, string] => [raw(image({ alt })), "wrong_value content.0.attrs.alt"]),
    ...[0, -1, 1.5, 1e9, "2", null].map((width): [unknown, string] => [raw(image({ width })), "wrong_value content.0.attrs.width"]),
    [raw(image({ height: 0 })), "wrong_value content.0.attrs.height"],
  ];
  for (const [input, answer] of cases) assert.equal(why(input), answer, JSON.stringify(input));
});

test("too much of it is refused, and that does not take long", () => {
  const nested = (levels: number) => JSON.parse(`${'{"type":"bulletList","content":[{"type":"listItem","content":[{"type":"paragraph"},'.repeat(levels)}{"type":"paragraph"}${"]}]}".repeat(levels)}`);
  assert.equal(why(raw(nested(10))), "taken");
  const cases: [name: string, input: unknown, answer: RegExp][] = [
    ["lists in lists", raw(nested(12)), /^too_deep content\.0/],
    ["100,000 lists in lists", raw(nested(100_000)), /^too_deep/],
    ["characters", raw(p("a".repeat(LIMITS.characters)), p("b")), /^too_long content\.1\.content\.0$/],
    ["a million paragraphs", { ...raw(), content: Array(1e6).fill(p()) }, /^too_long content\.\d+$/],
    ["columns", raw(table(row(...Array(LIMITS.columns + 1).fill(p())))), /^table_too_large content\.0\.content\.0$/],
    ["rows", raw(table(...Array(LIMITS.rows + 1).fill(row(p())))), /^table_too_large content\.0$/],
  ];
  for (const [name, input, answer] of cases) {
    const at = performance.now();
    assert.match(why(input), answer, name);
    assert.ok(performance.now() - at < 1000, name);
  }
});

test("characters that nobody sees go out, and a piece with nothing left goes along", () => {
  assert.deepEqual(doc(p("a\u0000b\u202ec\u0007\r\nd", "\u0000", "\ud800", "\u{1f469}\u200d\u{1f4bb}")).content, [p("abc\nd\ufffd\u{1f469}\u200d\u{1f4bb}")]);
  assert.deepEqual(doc(p("\u0000")).content, [p()]);
  assert.deepEqual(doc(p("a\u0008\u000b\u000c\u000e\u001f\u007f\u009f\u061c\u200e\u200f\u202a\u2066\u2069\ufffe\uffff\tb")).content, [p("a\tb")]);
});

test("a command is what somebody has to type", () => {
  assert.equal(toText(doc(code("ls\u00a0-l\u200b /m\u00ad\u2060\ufeffnt\u202e\r\n  next"))), "ls -l /mnt\n  next");
  assert.equal(toText(doc(p("a\u00a0b"))), "a\u00a0b"); // only in a command
});

test("the same article is always the same JSON, and what comes out goes in again", () => {
  const out = doc(
    h("Start"),
    p(text("a", bold, link("https://EXAMPLE.com")), text("b", link("https://example.com/"), bold), br, { ...br, marks: [bold] }, text("c", { type: "code" })),
    box("careful", ol(li(p("x"), image({ alt: "  two\n\u202e words " })))),
    code("ls"),
    table(row(p("x"), p())),
  );
  assert.deepEqual(out.content[1], p(text("ab", link("https://example.com/"), bold), br, br, text("c", { type: "code" })));
  assert.equal(out.v, 1);
  assert.equal(imagesOf(out).length, 1);
  assert.match(JSON.stringify(out), /"alt":"two words"/);
  assert.equal(JSON.stringify(readDoc(structuredClone(out))), JSON.stringify(out));
  assert.equal(JSON.stringify(readDoc({ content: out.content, type: "doc" })), JSON.stringify(out)); // without the version, as the editor gives it
});

test("an empty template leaves nothing", () => {
  const empty = doc(p(), box("need", ul(li(p()), li(p()))), h("Steps"), ol(li(p())), h("Good to know"), p(), h("Done?"), ticks(p(" ")), table(row(p(), p(" "))), code(" \n"));
  assert.deepEqual(tidy(empty).content, []);
});

test("what somebody filled in stays, and an empty part goes with the heading above it", () => {
  const out = tidy(doc(p("What for"), h("Before"), p(), h("Steps"), ol(li(p("Open it")), li(p()), li(p(), image())), h("Later"), p(), p()));
  assert.deepEqual(out.content, doc(p("What for"), h("Steps"), ol(li(p("Open it")), li(p(), image()))).content);
  assert.deepEqual(readDoc(out), out);
  assert.deepEqual(tidy(out), out);
});

test("a heading that somebody typed right above another one stays, an empty one goes", () => {
  const out = tidy(doc(h("Faults"), h("No picture"), p("Check the cable"), h("Empty"), p(), h("Later"), p(), p("Then this"), h(""), h(" "), h("The end")));
  assert.deepEqual(headingsOf(out).map((heading) => heading.text), ["Faults", "No picture", "Later", "The end"]);
});

test("a picture, a command and a table are never thrown away", () => {
  const all = doc(image(), code("ls"), table(row(p("x"), p())), table(row(image())));
  assert.deepEqual(tidy(all), all);
});

test("the name of a step: bold words that are a sentence or a line, otherwise the first sentence", () => {
  const steps = doc(
    ol(li(p(text("Open the server.", bold), " Go to the address.")), li(p(text("Never", bold), " press twice. Wait.")), li(p(text("Wait", bold), br, "20 seconds"))),
    p("In between"),
    ul(li(p("Not a step"))),
    ol(li(p("Go to stream.example.com and sign in. Then wait.")), li(p(text("Note:", bold), " the light is red.")), li(p(), image()), li(p(text("Is it on?", bold)))),
  );
  assert.deepEqual(stepsOf(steps), ["Open the server", "Never press twice", "Wait", "Go to stream.example.com and sign in", "Note: the light is red", "", "Is it on?"]);
  const parts = (...content: unknown[]) => {
    const [list] = doc(ol(li(p(...content)))).content;
    assert.ok(list?.type === "orderedList");
    const { name, rest } = nameOf(list.content[0]!);
    return [name, rest && toText({ type: "paragraph", content: rest })];
  };
  assert.deepEqual(parts(text("Wait", bold), br, "20 seconds"), ["Wait", "20 seconds"]);
  assert.deepEqual(parts(text("Open it.", bold), " Then wait."), ["Open it", "Then wait."]);
  assert.deepEqual(parts(text("Is it on?", bold)), ["Is it on?", ""]);
  assert.deepEqual(parts(text("Wait", bold)), ["Wait", ""]);
  assert.deepEqual(parts(text("Wait", bold), " ", br, "20 seconds"), ["Wait", "20 seconds"]);
  assert.deepEqual(parts(text("Go to the ", bold), text("schedule.", bold, link("https://example.com")), " Then wait."), ["Go to the schedule", null]); // a link does not get lost
  assert.deepEqual(parts(text("Never", bold), " press twice."), ["Never press twice", null]);
});

test("a heading has the place of its block as its name, for the links beside an article", () => {
  assert.deepEqual(headingsOf(doc(p("x"), h("One"), p(), h("Two"))), [{ id: "part-1", text: "One" }, { id: "part-3", text: "Two" }]);
});

test("the words of an article: a line per block", () => {
  assert.equal(toText(doc(h("Start"), p(br, "a", text("b", bold)), table(row(p("Port"), p("8000")), row(p(), p())), image({ alt: "The desk" }))), "Start\n\nab\nPort | 8000\nThe desk");
});

test("searching finds the address behind a word, not the letters by chance behind it", () => {
  const status = (words: string) => text(words, link("https://status.example.com/live?x=1"));
  const all = doc(p(status("Stream status"), " and ", text("Mixer", link("/handbook/12")), " and ", text("Rota", link("https://rota.example.com/#/week/9f3a")), " and ", status("again")));
  assert.equal(searchText(all), "Stream status and Mixer and Rota and again\nhttps://status.example.com/live\nhttps://rota.example.com/");
});

test("every picture with its place", () => {
  assert.deepEqual(imagesOf(doc(p("x"), ol(li(p("y"), image())))), [{ id: ID, where: ["content", "1", "content", "0", "content", "1"] }]);
});

const howto = (doc: Doc) => ({ kind: "howto" as const, doc });
const told = (before: Doc, after: Doc) =>
  compare(howto(before), howto(after)).map((change) => (change.kind === "changed" ? change.pieces.map((piece) => `${piece.kind}: ${piece.text}`) : `${change.kind}: ${toText(change.block)}`));

test("the difference: the words within a part, and whole parts that came or went", () => {
  const before = doc(p("Turn the desk off and wait ten counts."), p("Stays."), p("Goes."));
  const after = doc(p("Turn the ", text("mixing desk", bold), " off and wait twenty counts."), p("Stays."), ul(li(p("New"))));
  assert.deepEqual(told(before, after), [["same: Turn the ", "new: mixing ", "same: desk off and wait ", "gone: ten", "new: twenty", "same:  counts."], "same: Stays.", "gone: Goes.", "new: New"]);
  assert.ok(compare(howto(before), howto(structuredClone(before))).every((change) => change.kind === "same"));
  assert.deepEqual(told(doc(p("De reünie begint")), doc(p("De reünies begint"))), [["same: De ", "gone: reünie", "new: reünies", "same:  begint"]]);
  // Only bold: the words are the same, and it still tells.
  assert.deepEqual(told(doc(p("Wait")), doc(p(text("Wait", bold)))), ["gone: Wait", "new: Wait"]);
});

test("a word in one item says nothing about the others, and a step has the number that it has now", () => {
  const list = (type: string, ...words: string[]) => doc({ type, content: words.map((word) => ({ type: type === "taskList" ? "taskItem" : "listItem", content: [p(word)] })) });
  for (const type of ["bulletList", "orderedList", "taskList"]) assert.deepEqual(told(list(type, "One", "Two"), list(type, "Zero", "One", "Three")), ["new: Zero", "same: One", ["gone: Two", "new: Three"]]);
  assert.equal(compare(howto(list("orderedList", "One", "Two")), howto(list("orderedList", "Zero", "One", "Three"))).at(-1)!.step, 3);
  const steps = (third: string) => doc(ol(li(p("One")), li(p("Two"))), p("Between"), ol(li(p(third)), li(p("Four"))));
  const numbers = (kind: "howto" | "explanation") => compare({ kind, doc: steps("Three") }, { kind, doc: steps("Five") }).map((change) => `${change.step} ${change.kind}`);
  assert.deepEqual(numbers("howto"), ["1 same", "2 same", "0 same", "3 changed", "4 same"]);
  assert.deepEqual(numbers("explanation"), ["1 same", "2 same", "0 same", "1 changed", "2 same"]);
});

test("another picture or another address is never hidden behind words that changed too", () => {
  const step = (words: string, href: string, alt = {}) => doc(ol(li(p(text(words, link(href))), image(alt))));
  const before = step("Status", "https://example.com/a");
  assert.deepEqual(told(before, step("Stream", "https://example.com/a")), [["gone: Status", "new: Stream"]]);
  assert.deepEqual(told(before, step("Stream", "https://example.com/b")), ["gone: Status", "new: Stream"]);
  assert.deepEqual(told(before, step("Stream", "https://example.com/a", { id: ID.replace("0", "f") })), ["gone: Status", "new: Stream"]);
  // Only the address: the words are the same, and it still tells.
  assert.deepEqual(told(before, step("Status", "https://example.com/b")), ["gone: Status", "new: Status"]);
});

test("the difference between two very long articles does not take long, and keeps every word", () => {
  const lines = (middle: string) => doc(...Array.from({ length: 5000 }, (_, i) => p(i === 2500 ? middle : `${i}`)));
  assert.deepEqual(told(lines("one"), lines("three")).filter((change) => !change.includes("same: ")), [["gone: one", "new: three"]]);
  const long = (word: string) => doc(...Array.from({ length: 1000 }, (_, i) => p(`${i} ${`${word} `.repeat(12)}`)), p(`${word} `.repeat(20_000)));
  const [before, after] = [long("one"), long("three")];
  const at = performance.now();
  const changes = compare(howto(before), howto(after));
  assert.ok(performance.now() - at < 2000);
  const side = (kind: "gone" | "new") => changes.flatMap((change) => (change.kind === "changed" ? change.pieces.flatMap((piece) => (piece.kind === "same" || piece.kind === kind ? piece.text : [])).join("") : []));
  assert.equal(side("gone").join("\n"), toText(before));
  assert.equal(side("new").join("\n"), toText(after));
});

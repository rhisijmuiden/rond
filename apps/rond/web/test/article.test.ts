/** How an article and a difference look, as HTML, before somebody presses anything. */
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import type { Written } from "../../shared/handbook/contract";
import type { Block, Doc, Inline, Item, Mark } from "../../shared/handbook/format";

// The parts of the shell only work in a bundle. Of a text, the key will do.
const stubs: Record<string, string> = {
  "@rond/ui": `export const cx = (...all) => all.filter(Boolean).join(" ");
    export const Button = null, Field = null, IconButton = null, Input = null, Lightbox = null, UnreadableImage = null, buttonClass = null, copyText = null, useErrorText = null`,
  "react-i18next": 'export const useTranslation = () => ({ t: (key, values) => [key.replace("articleText.", ""), ...Object.values(values ?? {})].join(" ") })',
};
registerHooks({
  resolve: (specifier, context, next) => (specifier in stubs ? { url: `data:text/javascript,${encodeURIComponent(stubs[specifier]!)}`, shortCircuit: true } : next(specifier, context)),
});
Object.assign(globalThis, { React, location: { host: "rond.example.com" } }); // the first is what tsx makes of JSX
const { ArticleText } = await import("../handbook/text/ArticleText");
const { Changes } = await import("../handbook/text/Changes");
const { addressIn } = await import("../handbook/text/LinkTo");

const t = (text: string, ...marks: (Mark | "bold" | "code")[]): Inline => ({ type: "text", text, ...(marks.length > 0 && { marks: marks.map((mark) => (typeof mark === "string" ? { type: mark } : mark)) }) });
const link = (href: string): Mark => ({ type: "link", attrs: { href } });
const p = (...words: (string | Inline)[]) => ({ type: "paragraph" as const, content: words.map((word) => (typeof word === "string" ? t(word) : word)) });
const li = (...content: Block[]): Item => ({ type: "listItem", content });
const steps = (...content: Item[]): Block => ({ type: "orderedList", content });
const doc = (...content: Block[]): Doc => ({ type: "doc", v: 1, content });

const html = (element: React.ReactElement) => renderToStaticMarkup(React.createElement(MemoryRouter, null, element));
const page = (content: Block[], done?: number[]) => html(React.createElement(ArticleText, { doc: doc(...content), steps: done && { done: new Set(done), onToggle() {} } })).replace(/^<div class="article[^>]*>|<\/div>$/g, "");

test("a step of a how-to: its name is a button on a line of its own, and what is done is no longer open", () => {
  const list = steps(li(p(t("Zet hem uit.", "bold"), " Met de knop.")), li(p("Wacht tien tellen. Echt.")), li(p(t("Zet hem aan", "bold"))));
  const how = page([list, p("Tussendoor."), steps(li(p("En kijk.")))], [1]);
  assert.match(how, /<li id="step-1" class="done"><button type="button" aria-pressed="true" class="name"><span class="sr-only">step 1<\/span> <span>Zet hem uit<\/span><\/button><p>Met de knop\.<\/p><\/li>/);
  assert.match(how, /<li id="step-2" class="current"><button type="button" aria-pressed="false" class="name whole"><span class="sr-only">step 2<\/span> <span>Wacht tien tellen<\/span><\/button><p>Wacht tien tellen\. Echt\.<\/p><\/li>/);
  assert.match(how, /<li id="step-4"/, "the numbers go on in the next list");
  assert.match(page([list]), /<li id="step-1" class=""><p class="name">Zet hem uit<\/p><p>Met de knop\.<\/p><\/li>/, "an explanation has nothing to press");
});

test("where a link goes to, and what paper shows behind it", () => {
  const shows = (href: string, ...words: Inline[]) => page([p(...words.map((word) => ({ ...word, marks: [link(href), ...((word as { marks?: Mark[] }).marks ?? [])] }) as Inline))]);
  assert.equal(shows("/handbook/12", t("de server")), '<p><a data-address="rond.example.com/handbook/12" href="/handbook/12" data-discover="true">de server</a></p>');
  assert.equal(shows("https://example.com/a/", t("dit"), t(" hier", "bold")), '<p><a href="https://example.com/a/" target="_blank" rel="noopener noreferrer" data-address="example.com/a">dit<strong> hier</strong></a></p>');
  assert.equal(shows("https://example.com/", t("example.com")), '<p><a href="https://example.com/" target="_blank" rel="noopener noreferrer">example.com</a></p>');
  for (const href of ["javascript:alert(1)", "//example.com", "https://name:geheim@example.com/"]) assert.equal(shows(href, t("dit")), "<p>dit</p>", href);
});

test("every character of the text is there, and nothing of it becomes HTML", () => {
  const text = 'rm  -rf "$DIR"/* && echo <b>ç</b> 👍🏽';
  const exact = text.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  assert.equal(page([p(text, t(text, "code", "bold"))]), `<p>${exact}<strong><code>${exact}</code></strong></p>`);
  assert.ok(page([{ type: "codeBlock", content: [{ type: "text", text }] }]).includes(`>${exact}</code>`));
  assert.equal(page([p(t("https://example.com//a", "code"))]), "<p><code>https://<wbr/>example.com//<wbr/>a</code></p>");
});

test("boxes, tables, lists to tick and pictures", () => {
  assert.equal(page([{ type: "callout", attrs: { kind: "careful" }, content: [p("Pas op.")] }]), '<div role="group" aria-label="careful" data-callout="careful"><p data-label="true">careful</p><p>Pas op.</p></div>');
  const row = (...cells: ["tableHeader" | "tableCell", string][]) => ({ type: "tableRow" as const, content: cells.map(([type, text]) => ({ type, content: [p(text)] })) });
  const table = page([{ type: "table", content: [row(["tableHeader", "Wat"], ["tableHeader", "Adres"]), row(["tableHeader", "Beheer"], ["tableCell", "example.com"])] }]);
  assert.match(table, /<th scope="col"><p>Wat<\/p><\/th>.*<th scope="row"><p>Beheer<\/p><\/th><td><p>example\.com<\/p><\/td>/);
  assert.match(page([{ type: "taskList", content: [{ type: "taskItem", content: [p("Uit"), p("Echt")] }] }]), /<label><input type="checkbox"\/><span>Uit<\/span><\/label><p>Echt<\/p>/);
  const id = "0123456789abcdef0123456789abcdef";
  assert.match(page([{ type: "image", attrs: { id, alt: "De knop", width: 640, height: 480 } }]), new RegExp(`<button[^>]*><img [^>]*alt="De knop"[^>]*></button>`));
  assert.match(page([{ type: "image", attrs: { id, alt: "De knop", width: 640, height: 480 } }]), new RegExp(`src="/api/attachments/${id}"`));
});

test("a difference shows what went and what came, and how much stayed the same", () => {
  const written = (title: string, ...content: Block[]): Written => ({ kind: "howto", title, alsoCalled: "", doc: doc(...content) });
  const shows = (before: Written, after: Written) => html(React.createElement(Changes, { before, after }));
  const same = [p("Een."), p("Twee."), p("Drie.")];
  const now = written("Stream", ...same, p("Zet hem aan."), steps(li(p("Een."))));
  assert.equal(shows(now, now), "<p>changes.none</p>");
  const changed = shows(written("Stream", ...same, p("Zet hem uit.")), now);
  assert.match(changed, /^<div class="article changes"><div class="far">changes\.same 2<\/div><div><p>Drie\.<\/p><\/div><div><p><span>Zet hem <\/span><del>uit<\/del><ins>aan<\/ins><span>\.<\/span><\/p><\/div>/);
  assert.match(changed, /<ins><ol start="1"><li><p>Een\.<\/p><\/li><\/ol><\/ins><\/div>$/);
  assert.match(shows({ ...now, title: "De stream", kind: "explanation" }, now), /<strong>changes\.title<\/strong> <del>De stream<\/del><ins>Stream<\/ins><\/div><div><strong>changes\.kind<\/strong> <del>changes\.explanation<\/del><span> <\/span><ins>changes\.howto<\/ins>/);
});

test("what somebody types in the field for a link is an address, or something to look for", () => {
  const addresses: [string, string][] = [
    ["https://example.com/a b", ""], ["https://example.com", "https://example.com/"], ["example.com/a?b", "https://example.com/a?b"], ["www.example.com", "https://www.example.com/"],
    ["10.0.0.12:8080", "http://10.0.0.12:8080/"], ["encoder:8080/x", "http://encoder:8080/x"], ["stream.example.lan", "http://stream.example.lan/"],
    ["help@example.com", "mailto:help@example.com"], ["tel:112", "tel:112"], ["mailto:help@example.com", "mailto:help@example.com"],
    ["encoder", ""], ["de encoder", ""], ["3.5", ""], ["javascript:alert(1)", ""], ["file:///etc/passwd", ""], ["https://name:geheim@example.com", ""],
  ];
  for (const [typed, address] of addresses) assert.equal(addressIn(typed) ?? "", address, typed);
});

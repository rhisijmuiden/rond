/** The pages of the handbook and the links, with their real texts, as they are before somebody presses anything. */
import assert from "node:assert/strict";
import { createRequire, registerHooks } from "node:module";
import { mock, test } from "node:test";
import type { ComponentType } from "react";
import type { Article, ArticleRow, Handbook, Link, Links, Version } from "../../shared/handbook/contract";
import type { Doc, Inline } from "../../shared/handbook/format";
import handbookEn from "../handbook/i18n/en.json";
import handbookNl from "../handbook/i18n/nl.json";
import textEn from "../handbook/text/i18n/en.json";
import textNl from "../handbook/text/i18n/nl.json";
import { ago, dayOf, daysSince, monthsSince } from "../handbook/dates";
import { addressOf, findLinks, isOurs, shortUrl } from "../handbook/links";
import { byBest, groupsOf, inOrder, isOld, isSameTitle, piecesOf } from "../handbook/list";
import en from "../i18n/en.json";
import nl from "../i18n/nl.json";

// The house style only exists in a bundle, and of a browser there is as much as these pages ask for.
registerHooks({
  resolve: (specifier, context, next) => (specifier.startsWith("@brand/") ? { url: "data:text/javascript,export default {}", shortCircuit: true } : next(specifier, context)),
});
mock.timers.enable({ apis: ["setInterval", "Date"], now: new Date(2026, 4, 12, 15) }); // no midnight halfway a test
let isWide = true;
Object.assign(globalThis, {
  window: Object.assign(globalThis, { addEventListener() {} }),
  document: { documentElement: { dataset: {} }, addEventListener() {} },
  location: { host: "rond.example.com" },
  matchMedia: (query: string) => ({ addEventListener() {}, get matches() { return isWide && query.includes("width"); } }),
  BroadcastChannel: class extends EventTarget {},
});
// Outside a browser React wants something else in the place of what is live. Here it gets the same.
Object.assign(createRequire(import.meta.url)("react"), { useSyncExternalStore: (_: unknown, now: () => unknown) => now() });
const React = await import("react");
Object.assign(globalThis, { React }); // what tsx makes of JSX in another package
const { renderToString } = await import("react-dom/server");
const { getI18n } = await import("react-i18next");
const { MemoryRouter, Route, Routes } = await import("react-router-dom");
const { initI18n } = await import("../../../../packages/ui/src/i18n/index");
const { session, setLive } = await import("@rond/ui");
const { dropTitle } = await import("../handbook/actions");
const { Difference } = await import("../handbook/Difference");
const { nextOf } = await import("../handbook/Progress");
const { doneOf, keptOf } = await import("../handbook/steps");
const { ArticlePage } = await import("../pages/Article");
const { HandbookPage } = await import("../pages/Handbook");
const { HandbookSettingsPage } = await import("../pages/HandbookSettings");
const { LinksPage } = await import("../pages/Links");
const { VersionsPage } = await import("../pages/Versions");
initI18n({ en: { ...en, ...handbookEn, ...textEn }, nl: { ...nl, ...handbookNl, ...textNl } }, "Rond");
await getI18n().changeLanguage("en");

const signIn = (...roles: ("admin" | "lead" | "fixer")[]) => session.set({ ...session.get(), user: { id: 1, username: "sanne", displayName: "Sanne", email: null, roles, authProvider: "local" } } as never);
/** What stands on a page, without its elements. */
function wordsOn(page: ComponentType, address: string, path = address.split("?")[0]!) {
  const made = renderToString(React.createElement(MemoryRouter, { initialEntries: [address] }, React.createElement(Routes, null, React.createElement(Route, { path, element: React.createElement(page) }))));
  // Here React shows where two texts stand side by side. When a browser translated the page and one of them has to go, the whole page breaks.
  assert.doesNotMatch(made, /.{0,80}<!-- -->(?! <\/label>).{0,40}/);
  const html = made.replaceAll("<!-- -->", "");
  return { html, words: html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim() };
}
const inThisOrder = (words: string, ...parts: string[]) => assert.deepEqual([...parts].sort((a, b) => words.indexOf(a) - words.indexOf(b)), parts, words) ?? parts.forEach((part) => assert.ok(words.includes(part), `${part} in ${words}`));

const DAY = 24 * 60 * 60_000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY).toISOString();
const [milan, noor] = [{ id: 7, name: "Milan Visser" }, { id: 8, name: "Noor de Wit" }];
const row = (id: number, title: string, more: Partial<ArticleRow> = {}): ArticleRow => ({ id, title, kind: "explanation", categoryId: 1, steps: 0, lookedAt: daysAgo(3), problem: null, archived: false, ...more });
const CATEGORIES = [
  { id: 2, name: { en: "Studio", nl: "Studio" } },
  { id: 1, name: { en: "Network", nl: "Netwerk" } },
  { id: 3, name: { en: "Building", nl: "Gebouw" } },
];
const BOOK: Handbook = {
  categories: CATEGORIES,
  articles: [
    row(1, "The router", { problem: { by: milan }, lookedAt: daysAgo(500) }),
    row(2, "Restarting the wifi", { kind: "howto", steps: 2 }),
    row(3, "An old switch", { archived: true }),
    row(4, "The intercom", { categoryId: 2 }),
  ],
  toWrite: [{ id: 5, title: "The coffee machine", by: noor, at: daysAgo(3) }],
  drafts: [{ id: 9, articleId: null, title: "" }],
};
const DOC: Doc = {
  type: "doc",
  v: 1,
  content: [
    { type: "paragraph", content: [{ type: "text", text: "When nobody has wifi." }] },
    { type: "orderedList", content: ["Pull out the plug.", "Wait a minute."].map((text) => ({ type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text }] }] })) },
  ],
};
const PUBLISHED = daysAgo(20);
/** One version, and nobody said anything about it yet. */
const ARTICLE: Article = {
  ...{ ...BOOK.articles[1]!, alsoCalled: "", doc: DOC, lookedAt: PUBLISHED },
  ...{ version: { id: 20, by: milan, at: PUBLISHED }, checked: null, problems: [], links: [], related: [], writing: [], draftId: null },
};
const link = (id: number, name: string, more: Partial<Link> = {}): Link => ({ id, categoryId: 1, name, url: `https://${name.toLowerCase().replace(/\W+/g, "-")}.example.com/`, purpose: "", alsoCalled: "", onlyHere: false, articleId: null, changed: null, ...more });
const LINKS: Links = {
  categories: CATEGORIES,
  links: [
    link(1, "Router", { url: "http://10.0.0.1/", onlyHere: true, purpose: "Who is connected", articleId: 1 }),
    link(2, "Mixer 10", { categoryId: 2, alsoCalled: "sound desk" }),
    link(3, "Mixer 9", { categoryId: 2, changed: { by: milan, at: daysAgo(13) } }),
    link(4, "Status", { changed: { by: noor, at: daysAgo(14) } }),
  ],
};

test("when something was goes by the calendar, in words", () => {
  const now = new Date(2026, 2, 5, 9); // 5 March, at nine in the morning
  const at = (...when: [number, number, number, number?]) => new Date(...when).toISOString();
  assert.deepEqual([at(2026, 2, 5, 1), at(2026, 2, 4, 23), at(2026, 2, 2), at(2026, 2, 6)].map((iso) => daysSince(iso, now)), [0, 1, 3, 0]);
  assert.deepEqual([at(2025, 2, 5), at(2025, 2, 6), at(2026, 1, 4)].map((iso) => monthsSince(iso, now)), [12, 11, 1]);
  assert.deepEqual([at(2026, 2, 5), at(2026, 2, 4), at(2026, 1, 20), at(2026, 1, 16), at(2026, 0, 5), at(2026, 0, 3), at(2025, 0, 1)].map((iso) => ago(iso, "en", now)), ["today", "yesterday", "13 days ago", "2 weeks ago", "8 weeks ago", "2 months ago", "14 months ago"]);
  assert.deepEqual([at(2026, 0, 2), at(2025, 11, 31)].map((iso) => dayOf(iso, "nl", now)), ["2 januari", "31 december 2025"], "the year only when it is another one");
});

test("in a list explanations come before how-tos, by title, and categories in their own order", () => {
  assert.deepEqual(inOrder([row(1, "Studio 10"), row(2, "Aan de slag", { kind: "howto" }), row(3, "studio 9")]).map(({ id }) => id), [3, 1, 2]);
  const groups = (categories = CATEGORIES) => groupsOf(categories, BOOK.articles).map(({ category, items }) => [category.id, items.map(({ id }) => id)]);
  assert.deepEqual(groups(), [[2, [4]], [1, [1, 2, 3]]], "without the empty one");
  assert.deepEqual(groups(byBest(CATEGORIES, BOOK.articles)), [[1, [1, 2, 3]], [2, [4]]], "the one with the best first");
  assert.ok(isSameTitle(" The  intercom", "the Intercóm") && isSameTitle("the Intercóm", " The  intercom") && !isSameTitle("The intercom", "The intercom 2"));
  assert.deepEqual([daysAgo(360), daysAgo(367)].map((lookedAt) => isOld({ lookedAt })), [false, true]);
});

test("the ring has a piece for every article, and is round with any number of them", () => {
  for (const sizes of [[1], [3, 1], [80, 120, 40]]) {
    const pieces = piecesOf(sizes.map((n, i) => Array.from({ length: n }, (_, k) => `${i}.${k}`)));
    assert.deepEqual(pieces.map(({ item }) => item), sizes.flatMap((n, i) => Array.from({ length: n }, (_, k) => `${i}.${k}`)));
    const turn = (x: number, y: number) => ((Math.atan2(x - 100, 100 - y) * 180) / Math.PI + 360) % 360;
    let end = 0;
    for (const { path } of pieces) {
      const [x1, y1, isLarge, x2, y2] = /^M(\S+) (\S+)A82 82 0 ([01]) 1 (\S+) (\S+)$/.exec(path)!.slice(1).map(Number) as [number, number, number, number, number];
      const size = (turn(x2, y2) - turn(x1, y1) + 360) % 360;
      assert.ok(turn(x1, y1) > end && size < 360 / pieces.length && isLarge === Number(size > 180), `after the one before, and no larger than it can be: ${path}`);
      end = turn(x1, y1) + size;
    }
    assert.ok(end > 355 && end < 360, `it ends at the top: ${end}`);
  }
});

test("a tick belongs to a step by its name, and is gone after half a day", () => {
  const steps = ["Pull out the plug", "Wait", "Put it in", "Wait"];
  const kept = keptOf([1, 4], steps, 1000);
  assert.deepEqual([...doneOf(kept, steps, 1000)], [1, 4], "the second Wait, and not the first");
  assert.deepEqual([...doneOf(kept, ["Tell the others", "Pull out the plug", "Wait", "Put it in", "Wait"], 1000)], [2, 5], "a colleague put a step in between");
  assert.deepEqual([...doneOf(kept, ["Pull out the red plug", "Wait"], 1000)], []);
  assert.deepEqual([11, 12].map((hours) => doneOf(kept, steps, 1000 + hours * 60 * 60_000).size), [2, 0]);
  assert.deepEqual([[], [1, 2], [1, 3], [1, 2, 3, 4]].map((done) => nextOf(new Set(done), 4)), [1, 3, 2, 0], "the first that is not done comes next");
});

test("an address of the studio itself is known, and an address without https:// gets that", () => {
  const ours = ["10.0.0.60", "http://192.168.1.4:8080/x", "172.16.0.1", "172.31.255.1", "NAS", "nas/share", "https://stream.example.lan", "Printer.LOCAL"];
  const others = ["www.example.com", "https://example.com/10.0.0.1", "172.15.0.1", "172.32.0.1", "11.0.0.1", "10.example.com", "local.example.com", "mixer.lan.example.com", "https://lan.example.com?x=a.lan", ""];
  assert.deepEqual([...ours, ...others].filter(isOurs), ours);
  assert.deepEqual([" www.example.com/x ", "HTTP://example.com", "https:/example.com", "10.0.0.60", "nas:5000", "mixer.example.com:8080"].map(addressOf), ["https://www.example.com/x", "HTTP://example.com", "https:/example.com", "http://10.0.0.60", "http://nas:5000", "https://mixer.example.com:8080"]);
  assert.deepEqual(["https://www.example.com/", "http://10.0.0.1/a/", "mailto:help@example.com"].map(shortUrl), ["www.example.com", "10.0.0.1/a", "help@example.com"]);
});

test("the page with links finds them by everything that the server looks at", () => {
  const ids = (q: string, links = LINKS.links) => findLinks(links, q).found.map(({ id }) => id);
  assert.deepEqual(ids(""), [3, 2, 1, 4], "all of them, by name");
  assert.deepEqual([ids("sound"), ids("connected"), ids("10.0.0"), ids("mixer")], [[2], [1], [1], [3, 2]]);
  assert.deepEqual(findLinks(LINKS.links, "ruoter"), { found: [LINKS.links[0]], loose: true });
  assert.deepEqual(findLinks(LINKS.links, "xyzzy").found, []);
  assert.equal(ids("mixer", Array.from({ length: 150 }, (_, i) => link(i, `Mixer ${i}`))).length, 150, "none is left out");
});

test("the start page: what there is, what is wrong with it, and what is still missing", () => {
  signIn("fixer");
  setLive("/api/handbook", BOOK);
  const { words, html } = wordsOn(HandbookPage, "/handbook");
  inThisOrder(words, "All 3", "Explanation 2", "How-tos 1", "Untitled Draft, only you can see it.", "Studio", "The intercom", "Network", "The router Something is wrong, says Milan 16 months without a check", "Restarting the wifi", "2 of 3", "Have a look Not looked at for a year. Do you know if it is still right? The router 16 months ago", "The coffee machine Noor missed this 3 days ago", "Put aside (1)", "An old switch");
  assert.match(html, /aria-label="2 of 3 articles were checked in the last year"/);
  assert.doesNotMatch(words, /Building/);
  assert.match(html, /href="\/handbook\/new\?draft=9"/);
  assert.doesNotMatch(wordsOn(HandbookPage, "/handbook?kind=howto").words, /The intercom|The router Something/);
  signIn("admin");
  assert.match(wordsOn(HandbookPage, "/handbook").words, /Building No articles yet\. Only administrators see this\./);
  assert.doesNotMatch(wordsOn(HandbookPage, "/handbook?kind=howto").words, /Building/);
});

test("searching shows the line with the word, and Links as the last group", () => {
  signIn("fixer");
  setLive("/api/handbook", BOOK);
  const [router, wifi, , intercom] = BOOK.articles;
  const found = [{ ...router!, found: { in: "alsoCalled" as const, line: "wifi box" } }, wifi!, { ...intercom!, found: { in: "text" as const, line: "The wifi of the intercom" } }];
  setLive("/api/handbook/search?q=wifi", { articles: found, links: [LINKS.links[0]!], loose: false });
  const { words } = wordsOn(HandbookPage, "/handbook?q=wifi");
  inThisOrder(words, "3 articles and 1 link found.", "Network", "The router Also known as: wifi box", "Restarting the wifi", "Studio", "The intercom The wifi of the intercom", "Links", "Router Who is connected");
  assert.doesNotMatch(words, /Have a look|Put aside/, "only what was found");
  assert.doesNotMatch(wordsOn(HandbookPage, "/handbook?q=wifi&kind=howto").words, /The intercom|Router/);
  setLive("/api/handbook/search?q=ruoter", { articles: [router!], links: [], loose: true });
  inThisOrder(wordsOn(HandbookPage, "/handbook?q=ruoter").words, "Nothing has these words. Did you mean one of these?", "The router");
  setLive("/api/handbook/search?q=xyzzy", { articles: [], links: [], loose: false });
  inThisOrder(wordsOn(HandbookPage, "/handbook?q=xyzzy").words, "Nothing found for “xyzzy”", "Write this article", "Ask your question", "Put it on the list");
  assert.match(wordsOn(HandbookPage, "/handbook?q=xyzzy&kind=howto").words, /Search in everything/);
});

test("before there are main categories only an administrator can do something, and nobody can search", () => {
  setLive("/api/handbook", { ...BOOK, categories: [], articles: [], toWrite: [], drafts: [] });
  setLive("/api/links", { categories: [], links: [] });
  for (const [page, address] of [[HandbookPage, "/handbook"], [LinksPage, "/links"]] as const) {
    signIn("fixer");
    const { words, html } = wordsOn(page, address);
    assert.match(words, /An administrator makes the main categories first\.$/);
    assert.doesNotMatch(html, /<button|<input/);
    signIn("admin");
    inThisOrder(wordsOn(page, address).words, "Broadcast and streaming", "Building", "Take these over", "Make my own");
  }
  assert.doesNotMatch(wordsOn(HandbookSettingsPage, "/settings/handbook").words, /Make my own/, "it is there already");
  setLive("/api/handbook", { ...BOOK, articles: [], toWrite: [], drafts: [] });
  setLive("/api/links", { ...LINKS, links: [] });
  for (const [page, address, text] of [[HandbookPage, "/handbook", "There is nothing in the handbook yet."], [LinksPage, "/links", "There are no links yet."]] as const) {
    const { words, html } = wordsOn(page, address);
    assert.ok(words.includes(text), words);
    assert.deepEqual([html.split("<button").length - 1, html.includes("<input")], [1, false], "one sentence and one button");
  }
});

test("an article says what is wrong before it says anything else, and who said last that it is right", () => {
  signIn("fixer");
  setLive("/api/handbook", BOOK);
  const show = (article: Partial<Article>) => (setLive("/api/handbook/articles/2", { ...ARTICLE, ...article }), wordsOn(ArticlePage, "/handbook/2", "/handbook/:id"));
  const { words, html } = show({});
  inThisOrder(words, "Restarting the wifi 2 steps", "Written", "by Milan Not tried yet", "When nobody has wifi.", "Step 1. Pull out the plug", "Did it work?", "The newest one is at rond.example.com/handbook/2", "Earlier versions", "Put aside", "0/2 2 steps Pull out the plug Start");
  assert.equal(html.match(/<button[^>]*aria-pressed="false"/g)?.length, 2, "every step can be ticked");
  assert.doesNotMatch(words, /Delete|Goes with this/);
  assert.match(show({ version: { id: 21, by: noor, at: daysAgo(2) } }).words, /Changed on \d+ \w+, by Noor Not tried yet/, "she did not write it");
  signIn("admin");
  assert.match(show({}).words, /Delete/);
  const problems = [{ id: 1, by: noor, at: daysAgo(3), text: "There is no plug." }];
  const all = show({ problems, archived: true, draftId: 4 });
  inThisOrder(all.words, "Restarting the wifi 2 steps", "This was put aside", "You were still writing here", "Noor said 3 days ago that this did not work", "There is no plug.", "When nobody has wifi.");
  assert.doesNotMatch(all.words, /Is this right again/, "that is asked after somebody changed something");
  assert.match(all.html, /aria-label="Take it away"/, "an administrator can");
  signIn("fixer");
  assert.deepEqual([show({ problems }), show({ problems: [{ ...problems[0]!, by: { id: 1, name: "Sanne" } }] })].map((page) => page.html.includes("Take it away")), [false, true], "and who said it");
  const explanation = show({ kind: "explanation", steps: 0 });
  assert.match(explanation.words, /by Milan Not checked yet When .* Not checked yet\. Still right Not right/);
  assert.doesNotMatch(explanation.html, /aria-pressed|On this page/);
});

test("next to an article stands the rest of the handbook, but a phone has no room for it and does not get it", () => {
  signIn("fixer");
  setLive("/api/handbook", BOOK);
  setLive("/api/handbook/articles/2", ARTICLE);
  const show = () => wordsOn(ArticlePage, "/handbook/2", "/handbook/:id").words;
  inThisOrder(show(), "Studio", "Network", "The router", "Handbook Network", "Edit", "2 steps");
  isWide = false;
  assert.doesNotMatch(show(), /Network|The router/);
  isWide = true;
});

test("who said when that an article is right, and whether that still counts", () => {
  signIn("fixer");
  const show = (days: number, article: Partial<Article> = {}) => (setLive("/api/handbook/articles/2", { ...ARTICLE, lookedAt: daysAgo(days), checked: { id: 1, by: noor, at: daysAgo(days) }, ...article }), wordsOn(ArticlePage, "/handbook/2", "/handbook/:id"));
  assert.match(show(0).words, /Changed on \d+ \w+, by Milan Last worked today, by Noor When/);
  assert.match(show(2).words, /Last worked on \d+ \w+, by Noor When .* by Noor\. It worked/);
  assert.equal(show(30).words.match(/by Noor\. Changed after that\. Nobody has said yet that it still works\./g)?.length, 2, "at the top and at the end");
  const rings = (days: number) => show(days).html.match(/ring-arc/g)?.length ?? 0;
  assert.equal(rings(2) - rings(30), 2, "and there both rings are open as well");
  assert.match(show(400, { version: { id: 20, by: milan, at: daysAgo(500) } }).words, /by Noor\. That is a long time ago\./);
  assert.match(show(2, { version: { id: 20, by: noor, at: daysAgo(2) } }).words, /2 steps Last worked on/, "who wrote it did it as well");
  const closed = [0, 6, 8, 100, 500].map((days) => Number(/stroke-dasharray="([\d.]+) 200"/.exec(show(days, { version: { id: 20, by: milan, at: daysAgo(600) } }).html)![1]) / (2 * Math.PI * 18));
  assert.ok(closed[0]! >= 1 && closed[1]! >= 1 && closed.every((part, i) => i < 2 || (part < Math.min(1, closed[i - 1]!) && part > 0)), `the ring opens after a week, and further every day: ${closed}`);
});

test("below an article stands what goes with it, but not what was put aside", () => {
  signIn("fixer");
  const [router, , old, intercom] = BOOK.articles;
  setLive("/api/handbook/articles/2", { ...ARTICLE, links: [LINKS.links[0]!], related: [router!, old!, { ...intercom!, kind: "howto", steps: 3 }] });
  const { words } = wordsOn(ArticlePage, "/handbook/2", "/handbook/:id");
  inThisOrder(words, "Wait a minute", "Goes with this Links Router 10.0.0.1 Only on our network Read as well The router Explanation The intercom How-to, 3 steps");
  assert.doesNotMatch(words, /An old switch/);
});

test("a title that is still to write says who missed it, and a number that is nothing says that", () => {
  signIn("fixer");
  setLive("/api/handbook", BOOK);
  setLive("/api/handbook/articles/5", { ...BOOK.toWrite[0], writing: [milan], draftId: null });
  inThisOrder(wordsOn(ArticlePage, "/handbook/5", "/handbook/:id").words, "The coffee machine", "This is not written yet. Noor missed it 3 days ago.", "Write this article", "Milan is writing it already.");
  for (const id of ["x", "1e3", "-1"]) assert.match(wordsOn(ArticlePage, `/handbook/${id}`, "/handbook/:id").words, /This article does not exist/);
});

test("a title that is off the list already is no problem for who takes it off", async () => {
  const calls: string[] = [];
  let status = 200;
  Object.assign(globalThis, { fetch: async (path: string, { method }: { method: string }) => (calls.push(`${method} ${path}`), new Response("{}", { status })) });
  for (status of [200, 404]) await dropTitle(5);
  assert.deepEqual(calls, Array(2).fill("DELETE /api/handbook/to-write/5"));
  for (status of [409, 500]) await assert.rejects(dropTitle(5));
});

test("earlier versions: who and when, with the newest on top", () => {
  signIn("fixer");
  setLive("/api/handbook/articles/2", ARTICLE);
  setLive("/api/handbook/articles/2/versions", [{ id: 20, by: milan, at: daysAgo(20) }, { id: 12, by: null, at: daysAgo(30) }] satisfies Version[]);
  const { words } = wordsOn(VersionsPage, "/handbook/2/versions", "/handbook/:id/versions");
  inThisOrder(words, "Restarting the wifi", "Earlier versions", "Milan", "This is there now", "Somebody");
});

test("what is different in your own text leaves out the parts that you did not fill in", () => {
  const props = { article: ARTICLE, base: null, name: "Milan", onTaken() {}, onPublish() {}, discard: null };
  const show = (...under: Inline[]) => {
    const mine = { ...ARTICLE, doc: { ...DOC, content: [...DOC.content, { type: "heading", content: [{ type: "text", text: "Where is it?" }] }, { type: "paragraph", ...(under.length && { content: under }) }] } } as Article;
    return wordsOn(() => React.createElement(Difference, { ...props, mine }), "/").words;
  };
  assert.match(show(), /what is different in your text\. Nothing is different\./);
  assert.match(show({ type: "text", text: "In the hall." }), /Where is it\? In the hall\./);
});

test("links stand by category and name, and say who changed them in the last two weeks", () => {
  signIn("fixer");
  setLive("/api/links", LINKS);
  const { words, html } = wordsOn(LinksPage, "/links");
  inThisOrder(words, "All 4", "Works anywhere 3", "Our network 1", "Studio", "Mixer 9", "Mixer 10", "Network", "Router Who is connected 10.0.0.1 Only on our network Copy Copied Explanation", "Status");
  assert.match(words, /Mixer 9 Changed on \d+ \w+, by Milan/);
  assert.doesNotMatch(words, /by Noor/);
  assert.equal(html.match(/<a href="https?:[^>]*rel="noopener noreferrer"/g)?.length, 4);
  assert.doesNotMatch(wordsOn(LinksPage, "/links?where=here").words, /Mixer|Status/);
  assert.match(wordsOn(LinksPage, "/links?q=sound").words, /Mixer 10 Also known as: sound desk/);
  assert.match(wordsOn(LinksPage, "/links?q=xyzzy").words, /No link found/);
  setLive("/api/links", { ...LINKS, links: [...LINKS.links, link(5, "Rack", { categoryId: 2, purpose: "The router is in it" })] });
  inThisOrder(wordsOn(LinksPage, "/links?q=router").words, "Network Router", "Studio Rack");
});

/** Finding an article or a link: the words, the order, and who made a typing error. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { find, fold, lineWith, marked, type Folded } from "../shared/handbook/search.ts";
import type { Article, Found, Handbook } from "../shared/handbook/contract.ts";
import { addCategories, changed, doc, emptyHandbook, p, written } from "./handbook-world.ts";
import { ok, refused, somebody, startRond, type Somebody, type TestPlatform } from "./helpers.ts";

/** Title, other names, text. */
const ARTICLES: [string, string, string][] = [
  ["Geluidstafel", "mengpaneel, mixer", "De mengtafel in studio 1. Kijk bij stilte naar de kabels."],
  ["Studiozender", "", "Kastje op het dak dat het geluid naar de zendmast stuurt. Adres 10.0.0.12."],
  ["Router en firewall", "", "Alles wat van buiten komt gaat hierlangs. Adres 10.0.0.1."],
  ["Gastennetwerk opnieuw instellen", "wifi, internet voor bezoekers", "Nieuwe toegangscode maken op de router."],
  ["Netwerkkabels en patchkast", "", "Welke kabel naar welke kamer gaat."],
  ["Camera's in de studio", "", "Drie stuks, te bedienen met de afstandsbediening."],
  ["Back-up terugzetten", "", "Zet een bestand of een hele server terug van de opslag."],
  ["Bestandsserver", "netwerkschijf", "Hier staan alle opnames. De schijf raakt vol boven de 90 procent."],
  ["E-mailadres voor een nieuwe collega", "", "Account aanmaken en een adres kiezen."],
  ["Wachtwoord vergeten van je account", "", "Hou je telefoon bij je en kies een nieuw wachtwoord."],
  ["Koptelefoon geeft geen geluid", "", "Draai aan de knop van de verdeler."],
  ["Meterkast en stoppen", "stroomstoring, zekering", "Welke groep bij welke kamer hoort."],
  ["Toegangspas aanvragen", "", "Voor de voordeur van het gebouw."],
  ["Verwarming regelen", "cv, ketel", "De thermostaat hangt in de gang van Café Zuid."],
];
const items = ARTICLES.map((texts, i) => ({ id: i + 1, folded: texts.map(fold) as unknown as Folded }));
const first = (q: string) => find(items, q).found[0]?.id;

test("what somebody types gives the right one first", () => {
  const asked: [string, number][] = [
    ["mengtafel", 1], ["mixer", 1], ["tafel", 1], ["zender", 2], ["studio zender", 2], ["zendmast", 2],
    ["10.0.0.12", 2], ["10.0.0.1", 3], // the whole word goes before a part of one
    ["netwerk", 4], ["wifi", 4], ["kabel", 5], ["camera", 6], ["cameras", 6], ["CAMERA'S", 6], ["backup", 7], ["back-up", 7], ["server", 8], ["schijf", 8],
    ["mail", 9], ["email", 9], ["e-mail", 9], ["wachtwoord", 10], ["geen geluid", 11], ["stroom", 12], ["pas", 13], ["deur", 13], ["cafe", 14], ["café", 14], ["cv", 14],
  ];
  assert.deepEqual(asked.filter(([q, id]) => first(q) !== id), []);
  assert.deepEqual(asked.filter(([q]) => find(items, q).loose), []);
});

test("every word has to be somewhere, and nothing asked is nothing found", () => {
  assert.deepEqual(find(items, "wifi router").found.map((a) => a.id), [4]);
  assert.equal(find(items, "wifi vakantie").loose, true);
  for (const q of ["", "  ", "vakantie", "pizza"]) assert.deepEqual(find(items, q).found, [], q);
});

test("a typing error or two letters that changed places gives what looks like it, and says that it is a guess", () => {
  for (const [q, id] of [["wfii", 4], ["wachtwoort", 10], ["mixre", 1], ["stoppenkast", 12]] as const) assert.deepEqual([find(items, q).loose, first(q)], [true, id], q);
});

test("the title goes before the other names, those before the text, and what was put aside comes last", () => {
  const list = [["x", "x", "lamp"], ["x", "lamp", "x"], ["lamps", "x", "x"], ["lamp", "x", "x"], ["old lamp", "lamp", "lamp"]].map((folded, id) => ({ id, folded: folded as unknown as Folded, last: id === 4 }));
  assert.deepEqual(find(list, "Lamp").found.map((a) => a.id), [3, 1, 2, 0, 4]);
  assert.equal(find(Array.from({ length: 150 }, () => list[0]!), "lamp").found.length, 100);
});

test("the words are marked in the text as somebody typed it", () => {
  const shown = (text: string, q: string) => marked(text, q).map((piece) => (piece.hit ? `[${piece.text}]` : piece.text)).join("");
  for (const [text, q, wanted] of [
    ["Uw E-mail en e-mailadres", "email", "Uw [E-mail] en [e-mail]adres"],
    ["De foto's van Café Zuid", "foto cafe", "De [foto]'s van [Café] Zuid"],
    ["De foto's", "fotos", "De [foto's]"],
    ["\u{1f600} studio 2", "studio", "\u{1f600} [studio] 2"],
    ["Nothing", "x", "Nothing"],
  ] as const) assert.equal(shown(text, q), wanted);
  for (const text of ARTICLES.flat()) assert.equal(marked(text, "de studio").map((piece) => piece.text).join(""), text);
});

test("the line under a title has the word in it, also far into a long one", () => {
  const long = `${"Zet de schuif omhoog. ".repeat(20)}Bel dan de E-mail-dienst.${" En wacht.".repeat(20)}`;
  const line = lineWith(`Eerst iets anders\n${long}`, "Nieuwsbrief", "nieuwsbrief email")!;
  assert.match(line, /^….*E-mail.*…$/);
  assert.ok(line.length <= 142);
  assert.equal(lineWith("De E-mail gaat om twaalf uur weg", "Nieuwsbrief", "email"), "De E-mail gaat om twaalf uur weg");
  assert.equal(lineWith("E-mail", "Email", "email"), undefined, "it is in the title already");
});

let t: TestPlatform;
let kim: Somebody;
test.before(async () => {
  t = await startRond();
  kim = somebody(t, "kim", ["fixer"]);
});
test.beforeEach(() => {
  emptyHandbook(t);
  addCategories(t, "Studio");
});
test.after(() => t.stop());
const search = (q: string) => ok<Found>(kim("GET", `/api/handbook/search?q=${encodeURIComponent(q)}`));

test("the server says where the word stands, and with what line", async () => {
  const list = async () => (await ok<Handbook>(kim("GET", "/api/handbook"))).articles;
  const mixer = await written(kim, { title: "Geluidstafel", alsoCalled: "mengpaneel, mixer", doc: doc(p("Eerst dit"), p("Kijk bij stilte naar de kabels"), p("Meer", "https://help.example.com/tafel?word=zebra")) });
  await written(kim, { title: "Kabels" });
  const [one, two] = await list();
  assert.deepEqual(await search("kabels"), { articles: [two, { ...one, found: { in: "text", line: "Kijk bij stilte naar de kabels" } }], links: [], loose: false });
  assert.deepEqual((await search("MIXER")).articles, [{ ...one, found: { in: "alsoCalled", line: "mengpaneel, mixer" } }]);
  assert.deepEqual((await search("help.example")).articles, [{ ...one, found: { in: "text", line: "https://help.example.com/tafel" } }], "also an address that it has a link to");
  assert.deepEqual((await search("geluidstafle")).articles, [one], "a guess has no line");
  assert.equal((await search("geluidstafle")).loose, true);
  for (const q of ["zebra", ""]) assert.deepEqual(await search(q), { articles: [], links: [], loose: q !== "" });

  // Only the version that everybody sees counts.
  await changed(kim, mixer, { alsoCalled: "", doc: doc(p("Leeg")) });
  assert.deepEqual((await search("stilte mixer")).articles, []);
  await refused(kim("GET", `/api/handbook/search?q=${"x".repeat(201)}`), 400, "validation_failed");
});

test("links are searched together with the articles, and what was put aside comes last", async () => {
  const add = (name: string, more = {}) => ok(kim("POST", "/api/links", { categoryId: 1, name, url: "https://player.example.com", ...more }), 201);
  await add("Player", { purpose: "Listen to the radio", alsoCalled: "stream" });
  await add("Lamp");
  const old = await written(kim, { title: "Radio", doc: doc(p("Radio")) });
  await ok<Article>(kim("PATCH", `/api/handbook/articles/${old.id}`, { archived: true }));
  await written(kim, { title: "Other", doc: doc(p("Turn the radio on")) });
  const { articles, links, loose } = await search("radio");
  assert.deepEqual([articles.map((a) => a.title), links.map((l) => l.name), loose], [["Other", "Radio"], ["Player"], false]);
  assert.deepEqual((await search("stream")).links.map((l) => l.name), ["Player"]);
  assert.deepEqual((await search("player.example")).links.length, 2);
  // An article has this word, so a link that only looks like it stays away.
  await written(kim, { title: "Lamps in the hall" });
  assert.deepEqual([(await search("lamps")).articles.length, (await search("lamps")).links], [1, []]);
});

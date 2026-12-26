/** Writing in the handbook, on a line that breaks. Nobody may lose a word without being asked. */
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { beforeEach, mock, test } from "node:test";
import { FakeStorage, useStorage } from "../../../../packages/ui/test/storage";
import type { Article, Draft } from "../../shared/handbook/contract";
import type { Block, Doc } from "../../shared/handbook/format";

// Only what this needs of @rond/ui: the rest of it only works in a bundle.
const UI = new URL("../../../../packages/ui/src/", import.meta.url);
const NEEDED = `${["api", "drafts", "live", "sending", "watched"].map((file) => `export * from "${UI}${file}.ts";`).join("")} export const session = { get: () => ({ user: globalThis.user }) };`;
registerHooks({
  resolve: (specifier, context, next) => (specifier === "@rond/ui" ? { url: `data:text/javascript,${encodeURIComponent(NEEDED)}`, shortCircuit: true } : next(specifier, context)),
});

type Call = [call: string, body: Record<string, unknown>];
let calls: Call[] = [];
/** "down": it does not arrive. "lost": it does, but the answer does not. "ended": the session is over. "busy": Rond starts again. */
let reception: "good" | "down" | "lost" | "ended" | "busy" = "good";
/** Calls that are on their way there, for as long as this is a list: what happens meanwhile comes first. */
let onTheWay: (() => void)[] | null = null;
const letGo = async () => {
  const calls = onTheWay!;
  onTheWay = null;
  for (const go of calls) go();
  await settle();
};
/** What the server refuses with, whatever is asked. */
let refusal: { status: number; error: string } | null = null;
let drafts = new Map<number, Draft>();
let articles = new Map<number, Article>();
let numbers = 0;
let minutes = 0;
/** Every moment is later than the one before. */
const moment = () => new Date(Date.UTC(2026, 0, 1, 10, ++minutes)).toISOString();

/** What the contract says about drafts, and no more than that. */
function serve(method: string, path: string, body: Partial<Draft>): [status: number, answer: unknown] {
  if (path === "/api/handbook") return [200, { articles: [...articles.values()] }];
  const [, of, number, what] = /^\/api\/handbook\/(drafts|articles)(?:\/(\d+))?(?:\/(publish))?$/.exec(path)!;
  const id = Number(number);
  const gone: [number, unknown] = [404, { error: "not_found" }];
  if (of === "articles") return articles.has(id) ? [200, articles.get(id)] : gone;
  if (method === "POST" && !what) {
    if (body.articleId && !articles.has(body.articleId)) return gone;
    const mine = [...drafts.values()].find((d) => d.articleId === body.articleId && (d.articleId !== null || JSON.stringify(d.doc) === JSON.stringify(body.doc)));
    if (mine) return [200, mine];
    drafts.set(++numbers, { ...(body as Draft), id: numbers, savedAt: moment() });
    return [201, drafts.get(numbers)];
  }
  const draft = drafts.get(id);
  if (!draft) return gone;
  if (method === "GET") return [200, draft];
  if (method === "DELETE") return drafts.delete(id), [200, { ok: true }];
  if (body.savedAt !== draft.savedAt) return [409, { error: "draft_changed" }];
  if (!what) {
    drafts.set(id, { ...draft, ...body, savedAt: moment() });
    return [200, { savedAt: drafts.get(id)!.savedAt }];
  }
  if (!draft.title) return [400, { error: "article_title_required" }];
  const before = articles.get(draft.articleId ?? 0);
  if (before && before.version.id !== draft.baseVersionId) return [409, { error: "article_changed" }];
  drafts.delete(id);
  return [200, publish(before?.id ?? 100 + id, draft)];
}
/** Somebody publishes. */
function publish(id: number, { kind, title, alsoCalled, doc }: Pick<Draft, "kind" | "title" | "alsoCalled" | "doc">) {
  const article = { id, kind, title, alsoCalled, doc, version: { id: ++numbers, by: null, at: moment() } } as Article;
  articles.set(id, article);
  return article;
}

const window = new EventTarget();
const document = Object.assign(new EventTarget(), { hidden: false, querySelectorAll: () => [] });
Object.assign(globalThis, {
  window,
  document,
  fetch: async (path: string, { method, body }: { method: string; body?: string }) => {
    const sent = JSON.parse(body ?? "{}");
    if (method !== "GET") calls.push([`${method} ${path.replace("/api/handbook/", "")}`, sent]);
    if (onTheWay) await new Promise<void>((done) => onTheWay!.push(done));
    if (reception === "down") throw new TypeError("no connection");
    if (reception === "busy") return new Response("Bad Gateway", { status: 502 });
    const [status, answer] = reception === "ended" ? [401, { error: "unauthorized" }] : refusal && method !== "GET" ? [refusal.status, refusal] : serve(method, path, sent);
    if (reception === "lost") throw new TypeError("no connection");
    return new Response(JSON.stringify(answer), { status });
  },
});
mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
const { openWriting, startOf } = await import("../handbook/draft");
const { stopSending, unsaved, outcomes, isMessageOut } = await import("../../../../packages/ui/src/sending");
const { stateOf, watch } = await import("../../../../packages/ui/src/live");
const { clearDrafts } = await import("../../../../packages/ui/src/drafts");
type Writing = Awaited<ReturnType<typeof openWriting>>;

const settle = async () => {
  for (let i = 0; i < 30; i++) await new Promise((done) => setImmediate(done));
};
const wait = async (seconds: number) => {
  mock.timers.tick(seconds * 1000);
  await settle();
};
const says = (...lines: string[]): Doc => ({ type: "doc", v: 1, content: lines.map((text): Block => ({ type: "paragraph", ...(text && { content: [{ type: "text", text }] }) })) });
const picture = (id: string): Block => ({ type: "image", attrs: { id: id.repeat(32), alt: "", width: 10, height: 10 } });
/** What the server has, and what this browser kept. */
const there = () => [...drafts.values()].map(({ title, doc }) => [title, ...doc.content.flatMap((b) => ("content" in b && b.content?.[0] && "text" in b.content[0] ? b.content[0].text : []))].join("/"));
const kept = () => Object.keys(sessionStorage);
const said = () => outcomes.get().map(({ text, to }) => [text, to]);
const status = (writing: Writing) => writing.get().status;

const ME = 1;
/** Article 7 is there, and somebody opens it to write in it. */
const openSeven = () => openWriting(ME, 7, [...drafts.values()].find((d) => d.articleId === 7)?.id ?? null, startOf(articles.get(7)!));
const NEW = { kind: "howto", title: "Mast", alsoCalled: "", doc: says(""), categoryId: 2, baseVersionId: null } as const;

let page: Writing;
let leave: () => void;
beforeEach(async () => {
  stopSending();
  await wait(60);
  [calls, reception, onTheWay, refusal, drafts, articles, document.hidden] = [[], "good", null, null, new Map(), new Map(), false];
  useStorage("sessionStorage", new FakeStorage());
  clearDrafts(ME);
  Object.assign(globalThis, { user: { id: ME } });
  publish(7, { kind: "explanation", title: "Intercom", alsoCalled: "", doc: says("one") });
  page = await openSeven();
  leave = page.show();
});
/** The page is gone, and Rond is opened again: only what the browser kept is left. */
const loadAgain = async () => {
  unsaved.clear();
  await wait(60);
  page = await openSeven();
  await settle();
};
/** Presses the button, and waits for what comes of it. */
const publishPage = () => (void page.publish(), wait(0.01));

test("it is saved two seconds after the last key: all of it once, and after that only what changed", async () => {
  await wait(60);
  assert.deepEqual([calls, status(page)], [[], "begun"], "opening the page makes no draft");
  page.change({ title: "Intercom 1" });
  assert.deepEqual([status(page), kept(), [...unsaved.keys()]], ["saving", ["rond.draft.1.handbook.7"], ["handbook.7"]], "in the browser at once");
  await wait(1.5);
  page.change({ title: "Intercom 12" });
  await wait(1.5);
  assert.deepEqual(calls, [], "somebody who goes on typing is left alone");
  await wait(0.5);
  assert.deepEqual(calls, [["POST drafts", { articleId: 7, baseVersionId: articles.get(7)!.version.id, categoryId: null, kind: "explanation", title: "Intercom 12", alsoCalled: "", doc: says("one") }]]);
  assert.deepEqual([status(page), kept(), unsaved.size], ["saved", [], 0], "only now it says so");
  const { savedAt } = page.get().copy;
  page.change({ alsoCalled: "talkback" });
  await wait(2);
  assert.deepEqual(calls[1], ["PUT drafts/" + numbers, { savedAt, alsoCalled: "talkback" }]);
});

test("without an answer the same call goes again, and what was typed meanwhile goes with the next one", async () => {
  reception = "down";
  page.change({ doc: says("one", "two") });
  await wait(2);
  assert.equal(status(page), "waiting");
  page.change({ doc: says("one", "two", "three") });
  assert.equal(status(page), "waiting", "typing on does not make it better");
  const after = [];
  for (let second = 1; second <= 96; second++) {
    const before = calls.length;
    await wait(1);
    if (calls.length > before) after.push(second);
  }
  assert.deepEqual(after, [5, 15, 35, 65, 95]);
  assert.ok(calls.every(([, body]) => JSON.stringify(body) === JSON.stringify(calls[0]![1])), "exactly the same as the first time");
  assert.equal(unsaved.size, 1, "the browser still asks before it closes");
  reception = "good";
  window.dispatchEvent(new Event("online"));
  await settle();
  assert.deepEqual([there(), status(page), unsaved.size], [["Intercom/one/two/three"], "saved", 0], "at once when the connection is back");
});

test("a server that starts again is the same as no answer", async () => {
  reception = "busy";
  page.change({ title: "Intercom 1" });
  await wait(2);
  assert.equal(status(page), "waiting");
  reception = "good";
  await wait(5);
  assert.deepEqual([there(), status(page)], [["Intercom 1/one"], "saved"]);
});

test("only the answer got lost: it goes on without a word", async () => {
  page.change({ title: "Intercom 1 " });
  await wait(2);
  reception = "lost";
  page.change({ title: "Intercom 2 " });
  await wait(2);
  page.change({ title: "Intercom 3" });
  drafts.get(numbers)!.title = "Intercom 2"; // the server leaves out the space
  reception = "good";
  await wait(5);
  assert.deepEqual([there(), status(page), page.get().other], [["Intercom 3/one"], "saved", null]);
  assert.equal(drafts.size, 1);

  reception = "lost";
  page.change({ title: "Intercom 4" });
  await wait(2);
  page.change({ title: "Intercom 5" });
  reception = "good";
  await loadAgain(); // a phone threw the page away before there was an answer
  assert.deepEqual([there(), page.get().other, page.get().copy.text.title], [["Intercom 5/one"], null, "Intercom 5"], "also after the page was loaded again");
});

test("whoever went on writing on another screen has to choose", async () => {
  const id = () => page.get().copy.id!;
  const onPhone = (title: string) => drafts.set(id(), { ...drafts.get(id())!, title, savedAt: moment() });
  page.change({ title: "Here" });
  await wait(2);
  onPhone("On the phone");
  page.change({ title: "Here again" });
  await wait(2);
  assert.deepEqual([page.get().other?.title, there(), kept().length], ["On the phone", ["On the phone/one"], 1], "nothing is lost on either side");
  const asked = calls.length;
  await wait(60);
  assert.equal(calls.length, asked, "it waits for an answer");
  await page.keepThis();
  assert.deepEqual([there(), page.get().other, status(page)], [["Here again/one"], null, "saved"]);

  onPhone("On the phone again");
  page.change({ title: "Here once more" });
  await wait(2);
  page.takeOther();
  assert.deepEqual([page.get().copy.text.title, page.get().round, page.get().other, kept(), unsaved.size], ["On the phone again", 1, null, [], 0]);
  page.change({ alsoCalled: "talkback" });
  await wait(2);
  assert.equal(there()[0], "On the phone again/one");

  onPhone("On the phone once more");
  await publishPage();
  assert.deepEqual([page.get().other?.title, page.get().published], ["On the phone once more", null], "nothing goes out that this person did not see");
  await loadAgain();
  assert.deepEqual([page.get().copy.text.title, page.get().other?.title], ["On the phone again", "On the phone once more"], "and loading again does not choose for them");
});

test("a draft that was begun on another screen is not written over", async () => {
  drafts.set(50, { ...startOf(articles.get(7)!), id: 50, articleId: 7, savedAt: moment(), title: "On the phone" });
  page.change({ title: "Here" }); // this page was opened before that
  await wait(2);
  assert.deepEqual([page.get().other?.title, status(page), there()], ["On the phone", "refused", ["On the phone/one"]]);
});

test("a copy that is older than the draft does not get the last word", async () => {
  page.change({ title: "Old" });
  await wait(2);
  reception = "down";
  page.change({ title: "Old copy" });
  await wait(2);
  drafts.set(numbers, { ...drafts.get(numbers)!, title: "Newer", savedAt: moment() });
  reception = "good";
  await loadAgain();
  assert.deepEqual([page.get().copy.text.title, page.get().other?.title, there()], ["Old copy", "Newer", ["Newer/one"]]);
});

test("a draft that is gone: to the article when that says the same, and otherwise a new draft", async () => {
  page.change({ title: "Intercom 1" });
  await wait(2);
  const draft = drafts.get(numbers)!;
  drafts.clear(); // published on another screen
  publish(7, { ...draft, title: "Intercom 1", doc: says("one", "two") });
  page.change({ doc: says("one", "two", "") });
  await wait(2);
  assert.deepEqual([page.get().published?.id, drafts.size, unsaved.size], [7, 0, 0], "an empty line at the end is not another text");

  page = await openSeven();
  page.change({ title: "Other" });
  await wait(2);
  drafts.clear(); // thrown away on another screen
  page.change({ title: "Other 2" });
  await wait(2);
  assert.deepEqual([there(), page.get().published, status(page)], [["Other 2/one/two"], null, "saved"]);
});

test("when the article is gone, the text becomes a new one", async () => {
  articles.clear();
  page.change({ title: "Intercom 1" });
  await wait(2);
  const [draft] = drafts.values();
  assert.deepEqual([draft?.articleId, draft?.baseVersionId, page.get().gone, status(page)], [null, null, true, "saved"]);

  publish(7, { ...NEW, title: "Intercom", doc: says("one") });
  drafts.clear();
  page = await openSeven();
  page.loseArticle(); // the page heard it first
  await wait(60);
  assert.equal(drafts.size, 0, "nothing was written yet, so there is nothing to keep");
  page.change({ title: "Intercom 2" });
  await wait(2);
  assert.deepEqual([[...drafts.values()][0]?.articleId, page.get().gone], [null, true]);
  reception = "down";
  page.change({ title: "Intercom 3" });
  await loadAgain();
  assert.deepEqual([page.get().copy.text.title, page.get().gone], ["Intercom 3", true], "it still says so after loading again");
  await assert.rejects(openWriting(ME, 8, null, null), /not_found/);
});

test("a server that does not know the handbook is not asked over and over", async () => {
  refusal = { status: 404, error: "not_found" };
  page.change({ title: "Intercom 1" });
  await wait(2);
  assert.deepEqual([calls.length, status(page), kept().length], [2, "refused", 1]);
});

test("what the server refuses goes again after the next change, and not before", async () => {
  refusal = { status: 400, error: "validation_failed" };
  page.change({ title: "Bad" });
  await wait(2);
  assert.deepEqual([status(page), String(page.get().error), kept().length], ["refused", "Error: validation_failed", 1]);
  await wait(60);
  window.dispatchEvent(new Event("online"));
  await settle();
  assert.equal(calls.length, 1);
  refusal = null;
  page.change({ title: "Good" });
  assert.deepEqual([status(page), page.get().error], ["saving", null]);
  await wait(2);
  assert.deepEqual([there(), status(page)], [["Good/one"], "saved"]);

  refusal = { status: 413, error: "too_large" };
  page.change({ title: "Too large" });
  await wait(2);
  refusal = null;
  await publishPage();
  assert.equal(page.get().published?.title, "Too large", "or when somebody presses the button");
});

test("whoever walks on: what is left goes at once, and a line says what did not work", async () => {
  page.change({ title: "Intercom 1" });
  leave();
  await settle();
  assert.deepEqual([there(), said()], [["Intercom 1/one"], []], "without waiting two seconds");

  page = await openSeven();
  assert.deepEqual([page.get().copy.text.title, status(page)], ["Intercom 1", "resumed"]);
  leave = page.show();
  page.change({ title: "Bad" });
  refusal = { status: 400, error: "too_long" };
  leave();
  await settle();
  assert.deepEqual(said(), [["handbook.write.notSaved", "/handbook/7/edit"]]);
  page = await openSeven();
  assert.deepEqual([page.get().copy.text.title, status(page)], ["Bad", "refused"], "the text is still there");
  leave = page.show();
  assert.deepEqual(said(), [], "and now the page itself says it");
  leave();
  leave = page.show();
  await settle();
  assert.equal(said().length, 0, "gone and back at once is not walking on");
  leave();
  await settle();
  assert.equal(said().length, 1, "still not saved");
});

test("without reception it goes on after somebody walked on, and they find it when they are back", async () => {
  reception = "down";
  page.change({ title: "Intercom 1" });
  leave();
  await settle();
  const again = await openSeven();
  assert.equal(again, page, "the same text, that is still on its way");
  reception = "good";
  await wait(5);
  assert.deepEqual([there(), unsaved.size], [["Intercom 1/one"], 0]);
});

test("a draft in which nothing changed after all is thrown away when somebody walks on", async () => {
  page.change({ title: "Intercom 1" });
  await wait(2);
  assert.equal(drafts.size, 1);
  page.change({ title: "Intercom" });
  await wait(2);
  leave();
  await settle();
  assert.deepEqual([drafts.size, unsaved.size], [0, 0], "or colleagues read that somebody is writing");
  page = await openSeven();
  leave = page.show();
  page.change({ categoryId: 3 });
  leave();
  await settle();
  assert.equal(drafts.size, 1, "another category is a change as well");
});

test("a page that nobody sees any more saves at once", async () => {
  page.change({ title: "Intercom 1" });
  document.hidden = true;
  document.dispatchEvent(new Event("visibilitychange"));
  await settle();
  assert.deepEqual(there(), ["Intercom 1/one"]);
});

test("a picture that came in goes at once: only a few can wait for a draft", async () => {
  page.change({ doc: { ...says("one"), content: [...says("one").content, picture("a")] } });
  await settle();
  assert.deepEqual([calls.length, drafts.size], [1, 1]);
  page.change({ doc: { ...says("two"), content: [...says("two").content, picture("a")] } });
  await settle();
  assert.equal(calls.length, 1, "one that was there already waits like the rest");
});

test("the session ends while it saves: after signing in everything is there", async () => {
  const signIn = () => void setTimeout(stopSending, 1_000); // what the session does with a 401, once it has asked who is in
  window.addEventListener("rond:unauthorized", signIn);
  reception = "ended";
  page.change({ title: "Intercom 1" });
  await wait(2);
  assert.equal(status(page), "waiting", "nothing is wrong with the text");
  reception = "good";
  await wait(60);
  assert.deepEqual([calls.length, drafts.size, kept().length], [1, 0, 1], "this page has stopped, and the text is in the browser");
  page = await openSeven();
  await settle();
  assert.deepEqual([page.get().copy.text.title, there()], ["Intercom 1", ["Intercom 1/one"]]);
  window.removeEventListener("rond:unauthorized", signIn);
});

test("signing out asks first when something is not saved, and after it nothing comes back", async () => {
  reception = "down";
  page.change({ title: "Intercom 1" });
  await wait(2);
  assert.equal(await isMessageOut(), true);
  page.change({ title: "Intercom 2" });
  stopSending();
  clearDrafts();
  Object.assign(globalThis, { user: null });
  leave();
  reception = "good";
  await wait(60);
  assert.deepEqual([calls.length, drafts.size, kept(), unsaved.size, await isMessageOut()], [1, 0, [], 0, false]);
});

test("signing out while a save is on its way, or after a refusal: the next person hears nothing of it", async () => {
  onTheWay = [];
  page.change({ title: "Intercom 1" });
  await wait(2);
  stopSending();
  await letGo();
  assert.deepEqual([drafts.size, unsaved.size, status(page)], [1, 0, "saving"], "what comes in after that changes nothing");

  page = await openSeven();
  leave = page.show();
  refusal = { status: 400, error: "too_long" };
  page.change({ title: "Intercom 2" });
  await wait(2);
  stopSending();
  Object.assign(globalThis, { user: null });
  leave();
  await settle();
  assert.deepEqual(said(), []);
});

test("publishing first saves what is left, also the letters that the editor gave last", async () => {
  page.change({ title: "Intercom 1" });
  await wait(2);
  const done = page.publish();
  assert.equal(page.get().publishing, true, "the page locks the editor");
  page.change({ title: "Intercom 12" });
  await wait(0.01);
  await done;
  assert.deepEqual([page.get().published?.title, page.get().publishing, drafts.size, unsaved.size, kept(), said()], ["Intercom 12", false, 0, 0, [], []]);
  page.change({ title: "Too late" });
  leave();
  await wait(60);
  assert.deepEqual([drafts.size, articles.get(7)!.title], [0, "Intercom 12"], "it does not begin again after that");
});

test("publishing with nothing changed, and without a title: the server says what is missing", async () => {
  await publishPage();
  assert.deepEqual([page.get().published?.title, calls.length], ["Intercom", 2]);
  page = await openSeven();
  page.change({ title: "" });
  await publishPage();
  assert.deepEqual([page.get().publishing, String(page.get().error), status(page), unsaved.size], [false, "Error: article_title_required", "saved", 0]);
  page.change({ title: "Intercom" });
  await publishPage();
  assert.equal(page.get().published?.id, 7);
});

test("the category is gone when somebody publishes: the page hears which ones there are now", async () => {
  const forget = watch("/api/handbook", () => undefined);
  await settle();
  publish(8, { ...NEW, doc: says("two") });
  refusal = { status: 400, error: "category_unknown" };
  await publishPage();
  assert.equal((stateOf("/api/handbook").data as { articles: Article[] }).articles.length, 2);
  forget();
});

test("publishing without an answer: the same call again, until there is one", async () => {
  page.change({ title: "Intercom 1" });
  await wait(2);
  reception = "lost";
  await publishPage();
  assert.deepEqual([page.get().publishing, status(page), await isMessageOut()], [true, "waiting", true]);
  assert.equal(articles.get(7)!.title, "Intercom 1", "it did arrive");
  reception = "good";
  await wait(5);
  assert.deepEqual([page.get().published?.title, drafts.size], ["Intercom 1", 0], "the draft is gone, and the article says the same");

  page = await openSeven();
  onTheWay = [];
  page.change({ title: "Intercom 2" });
  await publishPage();
  onTheWay.shift()!(); // it is saved
  await settle();
  reception = "lost";
  await letGo();
  reception = "good";
  await loadAgain(); // a phone threw the page away before there was an answer
  assert.deepEqual([page.get().copy.id, page.get().copy.text.title, status(page)], [null, "Intercom 2", "begun"], "it is out, so there is nothing to go on with");
});

test("somebody else published meanwhile: nothing goes out until this person says so", async () => {
  const forget = watch("/api/handbook/articles/7", () => undefined);
  page.change({ title: "Mine" });
  await wait(2);
  const theirs = publish(7, { ...NEW, title: "Theirs", doc: says("one") });
  await publishPage();
  assert.deepEqual([articles.get(7)!.title, String(page.get().error), page.get().publishing, there()], ["Theirs", "Error: article_changed", false, ["Mine/one"]]);
  assert.equal((stateOf("/api/handbook/articles/7").data as Article).title, "Theirs", "the page can show what they did");
  forget();
  page.goOnFrom(theirs);
  await publishPage();
  assert.equal(page.get().published?.title, "Mine");
});

test("somebody else published before anything was changed here: their text comes on the screen", async () => {
  const theirs = publish(7, { ...NEW, title: "Theirs", doc: says("two") });
  assert.equal(page.isUntouched(), true);
  page.goOnFrom(theirs, true);
  assert.deepEqual([page.get().copy.text.title, page.get().copy.text.baseVersionId, page.get().round, page.isUntouched()], ["Theirs", theirs.version.id, 1, true]);
  await wait(60);
  assert.deepEqual(calls, []);

  page.change({ title: "Mine" });
  await wait(2);
  page.change({ title: "Theirs" });
  await wait(2);
  page.goOnFrom(publish(7, { ...NEW, title: "Theirs", doc: says("three") }), true);
  page.change({ title: "Mine" });
  await wait(2);
  assert.deepEqual(there(), ["Mine/three"], "also when there was a draft with their old text");
});

test("whoever walked on hears that it is out, or why it is not", async () => {
  page.change({ title: "Intercom 1" });
  void page.publish();
  leave();
  await wait(0.01);
  assert.deepEqual(said(), [["handbook.write.isOut", "/handbook/7"]]);
  page = await openSeven();
  page.change({ title: "" });
  await publishPage();
  assert.deepEqual(said()[1], ["handbook.write.notOut", "/handbook/7/edit"]);
});

test("thrown away is thrown away, also when a save is on its way", async () => {
  page.change({ title: "Intercom 1" });
  await wait(2);
  page.change({ title: "Intercom 2" });
  onTheWay = [];
  void page.save();
  const thrown = page.discard();
  const [save, remove] = onTheWay;
  onTheWay = null;
  drafts.clear();
  save!(); // it came in after that, and its answer is first
  await settle();
  remove!();
  await thrown;
  page.change({ title: "Intercom 3" });
  leave();
  await wait(60);
  assert.deepEqual([drafts.size, kept(), unsaved.size], [0, [], 0]);
});

test("throwing away without a connection does not work, and then nothing is lost", async () => {
  page.change({ title: "Intercom 1" });
  await wait(2);
  page.change({ title: "Intercom 2" });
  reception = "down";
  await assert.rejects(page.discard());
  assert.equal(kept().length, 1);
  reception = "good";
  await wait(5);
  assert.deepEqual(there(), ["Intercom 2/one"]);
});

test("a new article gets a number, and is found again under that", async () => {
  page = await openWriting(ME, null, null, NEW);
  leave = page.show();
  page.change({ title: "Mast 1" });
  assert.deepEqual([...unsaved.keys()], ["handbook.new"]);
  leave(); // before it has a number
  await settle();
  const id = page.get().copy.id!;
  assert.deepEqual([there(), [...unsaved.keys()], kept()], [["Mast 1"], [], []]);
  page.change({ alsoCalled: "tower" });
  assert.deepEqual([...unsaved.keys()], [`handbook.draft.${id}`]);
  await wait(2);
  page = await openWriting(ME, null, null, NEW); // "back", to the page as it was opened
  assert.deepEqual([page.get().copy.id, page.get().copy.text.title], [id, "Mast 1"]);
  page = await openWriting(ME, null, id, null);
  assert.equal(page.get().copy.text.title, "Mast 1");

  reception = "down";
  page.change({ title: "Mast 2" });
  assert.deepEqual([[...unsaved.keys()], kept()], [[`handbook.draft.${id}`], [`rond.draft.1.handbook.draft.${id}`]]);
  unsaved.clear();
  drafts.delete(id);
  publish(200, { ...NEW, title: "Mast 2", alsoCalled: "tower" });
  await wait(60);
  reception = "good";
  page = await openWriting(ME, null, id, null);
  await settle();
  assert.deepEqual([page.get().published?.id, drafts.size], [200, 0], "published on another screen: not a second article");
});

test("a new article that came out on another screen: what somebody changes here after that is a change of it", async () => {
  page = await openWriting(ME, null, null, NEW);
  page.change({ title: "Mast 1" });
  await wait(2);
  drafts.clear();
  publish(200, { ...NEW, title: "Mast 1", alsoCalled: "tower" });
  page.change({ doc: says("one", "two") });
  await wait(2);
  assert.deepEqual([[...drafts.values()].map((d) => [d.articleId, d.baseVersionId]), page.get().copy.articleId, status(page)], [[[200, null]], 200, "saved"]);
  await publishPage();
  assert.deepEqual([(page.get().error as { code: string }).code, status(page)], ["article_changed", "saved"], "not over what stands there");
});

test("a new article that was thrown away on another screen can be begun again", async () => {
  page = await openWriting(ME, null, null, { ...NEW, title: "Tower" });
  page.change({ title: "Tower 1" });
  await wait(2);
  drafts.clear();
  page = await openWriting(ME, null, null, { ...NEW, title: "Tower" });
  assert.deepEqual([page.get().copy.id, page.get().copy.text.title, status(page)], [null, "Tower", "begun"]);
  await assert.rejects(openWriting(ME, null, 999, null), /not_found/);
});

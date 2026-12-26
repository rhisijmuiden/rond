/** Who is behind this screen: one page of a made-up browser, with a made-up server. */
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { beforeEach, mock, test } from "node:test";
import { FakeStorage, useStorage } from "./storage.ts";

// Every page that is loaded has modules of its own. The texts are left out: they only exist in a bundle.
const TEXTS = "data:text/javascript,export const currentLanguage = () => 'nl', showLanguage = () => {}, takePendingLanguage = () => globalThis.pickedLanguage";
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "./i18n/index.ts") return { url: TEXTS, shortCircuit: true };
    const found = next(specifier, context);
    const page = context.parentURL?.split("?")[1];
    return page && specifier.startsWith("./") ? { ...found, url: `${found.url}?${page}` } : found;
  },
});

const JAN = { id: 1, roles: [] as string[], language: "nl" };
const PIA = { id: 2, roles: ["fixer"], language: "nl" };
const TOM = { ...JAN, id: 3 };
/** Whose session the cookie of this browser is. */
let inside: typeof JAN | null;
let initialPasswordInUse: boolean;
/** What is between the browser and the server. */
let line: "good" | "proxy" | "gone";
/** An answer is on its way until this is ready. */
let slow: Record<string, Promise<unknown>>;
/** The same for the version of Rond. */
let version: () => Promise<unknown>;
let calls: string[];
/** Who the page says it shows, with every call. */
let shown: (string | undefined)[];
/** Where the page went: loaded again, or to another address. */
let went: string[];
/** What it told the other tabs, and the channel to tell it something. */
let told: unknown[];
let channel: EventTarget;
/** The same for tabs of the first test version, which throw away what is typed at everything they hear. */
let toldOlder: unknown[];
let older: EventTarget;

function answer(url: string, who?: string): [body: unknown, status?: number] {
  if (line === "proxy") return [{}, 502];
  if (url === "/api/auth/status") return [{ user: inside && { ...inside }, sso: null, initialPasswordInUse }];
  if (url === "/api/auth/logout") {
    if (!inside) return [{ error: "unauthorized" }, 401];
    if (who !== String(inside.id)) return [{ error: "other_person" }, 401];
    inside = null;
  }
  return [{ version: "1.2.3" }];
}
globalThis.fetch = (async (url: string, { method = "GET", headers = {} }: { method?: string; headers?: Record<string, string> } = {}) => {
  calls.push(`${method} ${url}`);
  shown.push(headers["X-Rond-User"]);
  if (line === "gone") throw new TypeError("no connection");
  const [body, status] = answer(url, headers["X-Rond-User"]);
  await (url === "/api/system/info" ? version() : slow[url]);
  return new Response(JSON.stringify(body), { status });
}) as typeof fetch;
Object.assign(globalThis, {
  location: { reload: () => went.push("reload"), replace: (to: string) => went.push(to) },
  BroadcastChannel: class extends EventTarget {
    constructor(name: string) {
      super();
      if (name === "rond") older = this;
      else channel = this;
    }
    postMessage(message: unknown) {
      (this === older ? toldOlder : told).push(message);
    }
  },
});

/** Lets everything happen that can happen now. */
const settle = async () => {
  for (let i = 0; i < 10; i++) await new Promise((done) => setImmediate(done));
};
const hear = ({ id, roles }: typeof JAN, leaves = false) => channel.dispatchEvent(Object.assign(new Event("message"), { data: { id, roles, leaves } }));
const happens = (event: string, more = {}) => window.dispatchEvent(Object.assign(new Event(event), more));

let pages = 0;
/** A page that is loaded, in a new tab or again. What was on it is gone, what the browser keeps is still there. */
async function load() {
  mock.timers.reset();
  mock.timers.enable({ apis: ["setInterval"] });
  globalThis.window = new EventTarget() as never;
  [calls, shown, went, told, toldOlder] = [[], [], [], [], []];
  const { session, signOut, refresh, startSession } = await import(`../src/session.ts?page=${++pages}`);
  const { formOf, outcomes } = await import(`../src/sending.ts?page=${pages}`);
  startSession();
  await settle();
  return {
    signOut: signOut as (sure?: boolean) => Promise<void>,
    refresh: refresh as () => Promise<void>,
    shows: () => [session.get().status, session.get().user?.id],
    asks: () => session.get().askFirst,
    ended: () => session.get().ended,
    info: () => session.get().info,
    /** A message that stays on its way until the test says that it is there. */
    send: () =>
      new Promise<() => void>((onItsWay) => {
        const post = () => new Promise<void>((arrive) => onItsWay(arrive));
        void formOf(1, "report", { attachments: [] }, {}).send({ post, title: "No sound", page: "/", outcome: () => ({ text: "sent" }), onSent: () => {} });
      }),
    says: () => outcomes.get().map((o: { text: string }) => o.text),
  };
}
/** From now on the question who is in waits until the test lets its answer through. In the order in which they were asked. */
function holdAnswers() {
  const answers: (() => Promise<void>)[] = [];
  slow = {
    get "/api/auth/status"() {
      return new Promise<void>((arrives) => answers.push(() => (arrives(), settle())));
    },
  };
  return answers;
}
/** The same, until it no longer asks to be loaded again. */
async function arrive() {
  for (let i = 0; i < 3; i++) {
    const page = await load();
    if (went.length === 0) return page;
  }
  return assert.fail("it keeps loading");
}
const NOBODY = ["anonymous", undefined];
const BLANK = ["loading", undefined];
const DRAFT = "rond.draft.1.report";
/** What the tabs of this browser hold. Not every browser has this. */
const useLocks = (held?: { name: string }[]) => Object.defineProperty(navigator, "locks", { configurable: true, value: held && { request: () => undefined, query: async () => ({ held }) } });

beforeEach(() => {
  [inside, initialPasswordInUse, line, slow, version] = [JAN, false, "good", {}, () => Promise.resolve()];
  Object.assign(globalThis, { pickedLanguage: null });
  useLocks();
  useStorage("localStorage", new FakeStorage());
  useStorage("sessionStorage", new FakeStorage());
  sessionStorage.setItem(DRAFT, "{}");
});

test("it tells the other tabs who is in, and a second tab of the same person changes nothing", async () => {
  const page = await load();
  assert.deepEqual([page.shows(), told], [["ready", 1], [{ id: 1, roles: [], leaves: false }]]);
  assert.equal(shown.at(-1), "1", "the server hears who is on the screen");
  calls = [];
  hear(JAN);
  await settle();
  assert.deepEqual([page.shows(), told.length, calls, went], [["ready", 1], 1, [], []]);
});

const FOUND_OUT: [string, () => void][] = [
  ["another tab tells it", () => hear(TOM)],
  ["another tab tells it about the same person with another role", () => hear({ ...JAN, roles: ["lead"] })],
  ["it finds out by itself", () => ((inside = PIA), happens("rond:unauthorized"))],
];
for (const [how, find] of FOUND_OUT)
  test(`somebody else is in: everything goes and the page loads again, when ${how}`, async () => {
    const page = await load();
    find();
    await settle();
    assert.deepEqual([page.shows(), went], [BLANK, ["reload"]]);
  });

test("what comes in while the page is loading again changes nothing", async () => {
  let arrives = () => {};
  const later = new Promise<void>((done) => (arrives = done));
  version = () => later;
  const page = await load();
  slow = { "/api/auth/status": later };
  happens("rond:unauthorized");
  hear(TOM);
  arrives();
  await settle();
  assert.deepEqual([page.shows(), page.info(), went], [BLANK, undefined, ["reload"]]);
});

test("a tab of the first test version hears nothing until somebody has really signed out", async () => {
  const page = await load();
  assert.deepEqual([page.shows(), told.length, toldOlder], [["ready", 1], 1, []]);
  await page.signOut();
  assert.deepEqual([inside, toldOlder.length], [null, 1]);
  inside = JAN;
  const next = await load();
  line = "gone";
  await next.signOut();
  assert.deepEqual([next.shows()[0], toldOlder], ["leaving", []], "it would ask who is in, and that is still the same person");
});

test("somebody signs out in a tab of the first test version: this one goes along", async () => {
  const page = await load();
  older.dispatchEvent(Object.assign(new Event("message"), { data: "signed out in a newer page" }));
  await settle();
  assert.deepEqual([page.shows(), went], [["ready", 1], []], "that is for the older ones");
  inside = null;
  older.dispatchEvent(Object.assign(new Event("message"), { data: "signed out" }));
  await settle();
  assert.deepEqual([page.shows(), Object.keys(sessionStorage), went], [BLANK, [], ["/"]]);
});

test("a tab on the sign-in page goes along with somebody who signs in", async () => {
  inside = null;
  const page = await load();
  assert.deepEqual([page.shows(), told], [NOBODY, []]);
  hear(JAN);
  assert.deepEqual(went, ["reload"]);
});

// A language that was picked on the sign-in page goes to the server before the page is there.
for (const late of ["/api/auth/status", "/api/auth/profile"])
  test(`what a page asked for just before somebody else came in does not count (waiting for ${late})`, async () => {
    Object.assign(globalThis, { pickedLanguage: "en" });
    let arrives = () => {};
    slow = { [late]: new Promise<void>((done) => (arrives = done)) };
    const page = await load();
    assert.deepEqual(page.shows(), BLANK);
    inside = PIA;
    hear(PIA);
    arrives();
    await settle();
    assert.deepEqual([page.shows(), told, went], [["ready", 2], [{ id: 2, roles: ["fixer"], leaves: false }], []]);
    inside = null;
    happens("rond:unauthorized");
    await settle();
    assert.deepEqual(page.shows(), NOBODY, "that somebody came in is old news by now");
  });

test("on a slow line the first answer lets somebody in, however often they asked", async () => {
  line = "gone";
  const page = await load();
  assert.deepEqual(page.shows(), ["failed", undefined]);
  line = "good";
  const answers = holdAnswers();
  for (let i = 0; i < 3; i++) void page.refresh();
  await answers[0]!();
  assert.deepEqual(page.shows(), ["ready", 1]);
});

test("an answer that was overtaken by a newer one changes nothing", async () => {
  const page = await load();
  const answers = holdAnswers();
  void page.refresh();
  inside = null;
  void page.refresh();
  await answers[1]!();
  assert.deepEqual(page.shows(), NOBODY);
  await answers[0]!();
  assert.deepEqual([page.shows(), went], [NOBODY, []]);
});

for (const [when, connection] of [["is still loading", "good"], ["could not be loaded", "gone"]] as const)
  test(`somebody else came in when the page ${when}: nothing that was asked before that counts`, async () => {
    line = connection;
    let answers = holdAnswers();
    const page = await load();
    if (line === "gone") {
      line = "good";
      answers = holdAnswers();
      void page.refresh();
    }
    void page.refresh();
    inside = PIA;
    hear(PIA);
    for (let i = 0; i < 3; i++) {
      await answers[i]!();
      assert.deepEqual([page.shows()[1], told.length], i < 2 ? [undefined, 0] : [2, 1], `answer ${i}`);
    }
    assert.deepEqual(went, []);
  });

test("tabs that load at the same moment do not make each other ask again", async () => {
  let arrives = () => {};
  slow = { "/api/auth/status": new Promise<void>((done) => (arrives = done)) };
  const page = await load();
  for (let i = 0; i < 3; i++) hear(JAN);
  arrives();
  await settle();
  assert.deepEqual([page.shows(), calls], [["ready", 1], ["GET /api/auth/status", "GET /api/system/info"]]);
});

test("a session that ended by itself: the sign-in page, with the address and what was typed still there", async () => {
  const page = await load();
  inside = null;
  happens("rond:unauthorized");
  await settle();
  assert.deepEqual([page.shows(), went, Object.keys(sessionStorage)], [NOBODY, [], [DRAFT]]);
  assert.equal(page.ended(), true, "the sign-in page can say why it is there");
  await page.refresh();
  assert.equal(page.ended(), true);
  inside = TOM;
  const next = await load();
  assert.deepEqual([next.shows(), Object.keys(sessionStorage)], [["ready", 3], []], "somebody else does not get to see that");
});

test("a session that ended while a message was on its way: whoever signs in again hears that it was not sent", async () => {
  const page = await load();
  await page.send();
  happens("rond:unauthorized");
  await settle();
  assert.deepEqual([page.shows(), page.says()], [["ready", 1], []], "it is still on its way");
  inside = null;
  happens("rond:unauthorized");
  await settle();
  assert.deepEqual([page.shows(), page.says()], [NOBODY, []]);
  inside = JAN;
  assert.deepEqual((await load()).says(), ["sending.failed"]);
});

test("a page that could not be loaded comes back by itself", async () => {
  for (const again of [() => mock.timers.tick(5_000), () => happens("online")]) {
    line = "proxy";
    const page = await load();
    assert.deepEqual(page.shows(), ["failed", undefined]);
    line = "good";
    again();
    await settle();
    assert.deepEqual(page.shows(), ["ready", 1]);
  }
});

test("the first administrator keeps the language on the screen, nobody else does", async () => {
  const saved = () => calls.filter((c) => c === "PUT /api/auth/profile").length;
  for (const [person, first, expected] of [
    [{ ...JAN, language: "en", authProvider: "local" }, true, 1],
    [{ ...JAN, language: "en", authProvider: "entra" }, true, 0],
    [{ ...JAN, language: "en", authProvider: "local" }, false, 0],
  ] as const) {
    [inside, initialPasswordInUse] = [person as never, first];
    await load();
    assert.equal(saved(), expected);
  }
});

test("a short hiccup: what is on the screen stays", async () => {
  const page = await load();
  for (line of ["gone", "proxy"]) {
    happens("rond:unauthorized");
    await settle();
    assert.deepEqual([page.shows(), went], [["ready", 1], []]);
  }
});

test("the page is there before the version and the update notice, and also without them", async () => {
  version = () => new Promise(() => {});
  const early = await load();
  assert.deepEqual([early.shows(), early.info()], [["ready", 1], undefined]);
  version = () => Promise.reject(new TypeError("no connection"));
  const page = await load();
  assert.deepEqual([page.shows(), page.info()], [["ready", 1], null]);
  for (version of [() => Promise.resolve(), () => Promise.reject(new TypeError("no connection"))]) {
    happens("rond:unauthorized");
    await settle();
    assert.deepEqual([page.shows(), page.info()], [["ready", 1], { version: "1.2.3" }], "what is there stays");
  }
});

const no = () => assert.fail("storage does not work");
/** How localStorage can be. */
const STORAGE: Record<string, () => unknown> = {
  on: () => undefined,
  off: () => useStorage("localStorage", no),
  full: () => useStorage("localStorage", { getItem: () => null, setItem: no, removeItem: () => undefined }),
};
for (const [how, storage] of Object.entries(STORAGE)) {
  test(`signing out: everything goes at once, the other tabs hear it, and it ends at the start page (storage ${how})`, async () => {
    storage();
    const page = await load();
    let arrives = () => {};
    slow = { "/api/auth/logout": new Promise<void>((done) => (arrives = done)) };
    const done = page.signOut();
    await settle();
    assert.deepEqual([page.shows(), Object.keys(sessionStorage), told.at(-1)], [BLANK, [], { id: 1, roles: [], leaves: true }]);
    arrives();
    await done;
    assert.deepEqual([went, inside], [["/"], null]);
    const next = await arrive();
    assert.deepEqual([next.shows(), next.ended()], [NOBODY, false]);
  });

  // An earlier version kept a browser out for good in these two.
  test(`signing out offline, and a new tab when the session is long gone: the sign-in page (storage ${how})`, async () => {
    storage();
    const page = await load();
    line = "gone";
    await page.signOut();
    [inside, line] = [null, "good"];
    assert.deepEqual((await arrive()).shows(), NOBODY);
    inside = JAN;
    assert.deepEqual((await arrive()).shows(), ["ready", 1], "and signing in works again");
  });

  test(`signing out when the session has just ended: the sign-in page (storage ${how})`, async () => {
    storage();
    const page = await load();
    inside = null;
    await page.signOut();
    assert.deepEqual(went, ["/"]);
    assert.deepEqual((await arrive()).shows(), NOBODY);
  });
}

test("signing out while a message is on its way: it asks first, and leaves when they are sure", async () => {
  for (const sure of [true, false]) {
    inside = JAN;
    const page = await load();
    const arrive = await page.send();
    [calls, told] = [[], []];
    await page.signOut();
    assert.deepEqual([page.asks(), page.shows(), calls, told], [true, ["ready", 1], [], []]);
    if (!sure) arrive();
    await settle();
    await page.signOut(sure);
    assert.deepEqual([went, inside], [["/"], null], sure ? "they are sure" : "it is there by now");
  }
});

test("the question before signing out goes away when there is nothing to wait for any more", async () => {
  const page = await load();
  const arrive = await page.send();
  await page.signOut();
  const aSecond = async () => (mock.timers.tick(1_000), await settle(), page.asks());
  assert.equal(await aSecond(), true);
  arrive();
  await settle();
  assert.deepEqual([await aSecond(), page.shows(), went], [false, ["ready", 1], []], "and they stay, because it can have failed");
});

test("signing out while another tab still sends: it asks as well", async () => {
  useLocks([{ name: "something else" }]);
  const page = await load();
  useLocks([{ name: "rond.sending" }]);
  await page.signOut();
  assert.deepEqual([page.asks(), page.shows(), went], [true, ["ready", 1], []]);
  useLocks([{ name: "something else" }]);
  await page.signOut();
  assert.deepEqual(went, ["/"]);
});

test("signing out works in a browser that cannot tell what other tabs do, or cannot give up on an answer", async () => {
  const { timeout } = AbortSignal;
  Object.defineProperty(navigator, "locks", { configurable: true, value: { query: () => Promise.reject(new Error("not here")) } });
  Object.assign(AbortSignal, { timeout: undefined });
  try {
    await (await load()).signOut();
    assert.deepEqual([went, inside], [["/"], null]);
  } finally {
    Object.assign(AbortSignal, { timeout });
  }
});

test("signing out without a connection: it says so, and keeps trying", async () => {
  for (const [bad, again] of [["gone", () => mock.timers.tick(5_000)], ["proxy", () => happens("online")]] as const) {
    [inside, line] = [JAN, "good"];
    const page = await load();
    line = bad;
    await page.signOut();
    again();
    await settle();
    assert.deepEqual([page.shows(), went, inside], [["leaving", undefined], [], JAN]);
    line = "good";
    again();
    await settle();
    assert.deepEqual([went, inside, Object.keys(localStorage)], [["/"], null, []]);
  }
});

test("signing out without a connection: an answer from before that does not bring anybody back", async () => {
  const page = await load();
  const answers = holdAnswers();
  void page.refresh();
  line = "gone";
  await page.signOut();
  await answers[0]!();
  assert.deepEqual([page.shows(), went], [["leaving", undefined], []]);
});

test("somebody who left without a connection is signed out by the next page, before it shows anything", async () => {
  const page = await load();
  line = "gone";
  await page.signOut();
  line = "good";
  const next = await load();
  assert.deepEqual([next.shows(), calls, went, inside], [BLANK, ["POST /api/auth/logout"], ["/"], null]);
});

test("a sign-out that comes late never ends the session of somebody who came after", async () => {
  const page = await load();
  line = "gone";
  await page.signOut();
  [inside, line] = [PIA, "good"];
  assert.deepEqual([(await arrive()).shows(), inside, Object.keys(localStorage)], [["ready", 2], PIA, []]);
});

test("another tab signs out: this one goes along, also when it was asleep until long after that, or shows the sign-in page", async () => {
  for (inside of [JAN, null]) {
    sessionStorage.setItem(DRAFT, "{}");
    const page = await load();
    calls = [];
    hear(JAN, true);
    assert.deepEqual([page.shows(), Object.keys(sessionStorage), went, calls], [BLANK, [], ["/"], []]);
  }
});

test("another tab cannot sign out: this one keeps trying as well, and goes along when the other one was first", async () => {
  const hears = async () => {
    const page = await load();
    [line, calls] = ["gone", []];
    localStorage.setItem("rond.leaving", "1");
    hear(JAN, true);
    await settle();
    return page;
  };
  const opens = () => {
    line = "gone";
    localStorage.setItem("rond.leaving", "1");
    return load();
  };
  for (const start of [hears, opens]) {
    const page = await start();
    assert.deepEqual([page.shows(), went], [["leaving", undefined], []]);
    line = "good";
    localStorage.removeItem("rond.leaving");
    mock.timers.tick(5_000);
    await settle();
    assert.deepEqual([went, calls], [["/"], ["POST /api/auth/logout"]]);
  }
});

test("somebody else signs out in another tab: that is not about this one", async () => {
  const page = await load();
  hear(PIA, true);
  await settle();
  assert.deepEqual([page.shows(), went], [["ready", 1], []]);
});

test("back to a page that the browser kept as it was", async () => {
  const page = await load();
  calls = [];
  happens("pageshow", { persisted: true });
  await settle();
  assert.deepEqual([page.shows(), calls[0], went], [["ready", 1], "GET /api/auth/status", []]);
  await page.signOut();
  happens("pageshow", { persisted: true });
  assert.deepEqual(went, ["/", "reload"]);
});

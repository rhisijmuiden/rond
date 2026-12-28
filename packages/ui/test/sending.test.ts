import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { ApiError, put } from "../src/api.ts";
import { clearDrafts, readDraft } from "../src/drafts.ts";
import { cover, dismiss, formOf, holdsSomething, isMessageOut, losesSomething, outcomes, stopSending, tellInterrupted, unsaved, untilConfirmed, type Message, type Pictures } from "../src/sending.ts";
import { FakeStorage, useStorage } from "./storage.ts";

const EMPTY = { mode: null as "reply" | "note" | null, body: "", attachments: [] as { id: string }[] };
type Draft = typeof EMPTY;
/** Pictures that are on their way until the test says how it ends. */
let trips: { name: string; arrive: () => void; fail: (why: unknown) => void; progress: (part: number) => void; stopped: () => boolean }[] = [];
let removed: string[] = [];
const pictures: Pictures<{ id: string }> = {
  send: (file, progress, signal) =>
    new Promise((resolve, reject) => {
      signal.addEventListener("abort", () => reject(new DOMException("Stopped", "AbortError")));
      trips.push({ name: file.name, arrive: () => resolve({ id: file.name }), fail: reject, progress, stopped: () => signal.aborted });
    }),
  remove: ({ id }) => void removed.push(id),
};
const file = (name: string, type = "image/png") => new File(["x"], name, { type });
/** Lets everything happen that can happen now. */
const settle = () => new Promise((done) => setImmediate(done));
const open = (key = "reply.7", person = 1) => formOf<Draft, string>(person, key, EMPTY, pictures);
const names = (form: ReturnType<typeof open>) => form.get().draft.attachments.map((a) => a.id);

/** The message, on its way until the test says how it ends. */
let posts: { ids: string[]; answer: (said: string) => void; fail: (why: unknown) => void }[] = [];
let followed: string[] = [];
const message: Message<string> = {
  post: (ids) => new Promise((answer, fail) => void posts.push({ ids, answer, fail })),
  onSent: (answer) => void followed.push(answer),
  title: "No sound",
  outcome: (answer) => ({ text: "composer.sent", to: `/tickets/${answer}` }),
  page: "/tickets/7",
};
const SENT = { form: "1.reply.7", title: "No sound", text: "composer.sent", to: "/tickets/7" };
const NOT_SENT = { form: "1.reply.7", title: "No sound", text: "sending.failed", to: "/tickets/7", link: "sending.back" };
const OFFLINE = new TypeError("no connection");

beforeEach(() => {
  useStorage("sessionStorage", new FakeStorage());
  stopSending();
  clearDrafts(1); // person 1 is in
  trips = [];
  removed = [];
  posts = [];
  followed = [];
});

test("a message without pictures", async () => {
  const form = open();
  form.show();
  form.change({ mode: "reply", body: "Try the other cable" });
  assert.deepEqual(readDraft(1, "reply.7", EMPTY).body, "Try the other cable");
  void form.send(message);
  await settle();
  assert.equal(form.get().phase, "message");
  posts[0]!.answer("7");
  await settle();
  assert.deepEqual(form.get(), { draft: EMPTY, uploads: [], remark: null, phase: null, error: null, calledOff: false, sent: "7" });
  assert.deepEqual([followed, outcomes.get(), Object.keys(sessionStorage)], [["7"], [], []]);
  form.seen();
  assert.equal(form.get().sent, null);
});

test("pictures arrive one after the other, and the message waits for all of them", async () => {
  const form = open();
  form.show();
  form.add([file("a"), file("b")]);
  void form.send(message);
  await settle();
  assert.deepEqual([trips.map((t) => t.name), form.get().phase], [["a"], "pictures"]);
  trips[0]!.progress(0.5);
  assert.equal(form.get().uploads[0]!.part, 0.5);
  trips[0]!.arrive();
  await settle();
  assert.deepEqual([trips.map((t) => t.name), names(form), posts.length], [["a", "b"], ["a"], 0]);
  trips[1]!.arrive();
  await settle();
  assert.deepEqual([posts[0]!.ids, form.get().phase], [["a", "b"], "message"]);
});

test("pressed twice, sent once", async () => {
  const form = open();
  void form.send(message);
  void form.send(message);
  await settle();
  void form.send(message);
  await settle();
  assert.equal(posts.length, 1);
});

test("leaving before anything was sent: the picture still arrives", async () => {
  const form = open();
  const leave = form.show();
  form.change({ body: "Look at this" });
  form.add([file("a")]);
  await settle();
  leave();
  assert.ok(losesSomething());
  trips[0]!.arrive();
  await settle();
  assert.deepEqual([names(open()), readDraft(1, "reply.7", EMPTY).attachments, outcomes.get(), losesSomething()], [["a"], [{ id: "a" }], [], false]);
});

test("leaving while a picture is on its way: the message follows, and a line says so", async () => {
  const form = open();
  const leave = form.show();
  form.change({ body: "Look at this" });
  form.add([file("a")]);
  void form.send(message);
  await settle();
  leave();
  trips[0]!.arrive();
  await settle();
  assert.deepEqual([posts[0]!.ids, form.get().phase], [["a"], "message"]);
  posts[0]!.answer("7");
  await settle();
  assert.deepEqual(outcomes.get(), [SENT]);
  assert.deepEqual(followed, ["7"], "the lists still have to know");
  open().show();
  assert.deepEqual([open().get().draft, open().get().sent], [EMPTY, null], "nothing pops up later");
  assert.equal(outcomes.get().length, 1, "an empty form alone does not say that it was sent");
  void form.send(message);
  assert.deepEqual(outcomes.get(), [], "but it says nothing about the next one");
});

test("coming back while it is busy: the form tells it from there on", async () => {
  for (const back of ["pictures", "message"] as const) {
    const form = open(`reply.${back}`);
    form.show()();
    form.add([file("a")]);
    void form.send(message);
    await settle();
    if (back === "message") trips.at(-1)!.arrive();
    await settle();
    form.show();
    assert.equal(form.get().phase, back);
    if (back === "pictures") trips.at(-1)!.arrive();
    await settle();
    posts.at(-1)!.answer("7");
    await settle();
    assert.deepEqual([form.get().phase, form.get().sent, outcomes.get()], [null, "7", []], back);
  }
});

test("it fails while somebody is away: a line until they are back, and everything is still there", async () => {
  const form = open();
  const leave = form.show();
  form.change({ mode: "note", body: "Look at this" });
  form.add([file("a")]);
  void form.send(message);
  await settle();
  trips[0]!.arrive();
  await settle();
  leave();
  posts[0]!.fail(OFFLINE);
  await settle();
  assert.deepEqual(outcomes.get(), [{ ...NOT_SENT, error: OFFLINE }]);
  const leaveAgain = open().show();
  assert.deepEqual([outcomes.get(), form.isNews()], [[], true], "the form says it now");
  assert.deepEqual([form.get().error, form.get().phase, form.get().draft], [OFFLINE, null, { mode: "note", body: "Look at this", attachments: [{ id: "a" }] }]);
  leaveAgain();
  open().show();
  assert.deepEqual([outcomes.get(), form.isNews()], [[], false], "they know it already");

  void form.send(message);
  assert.equal(form.get().error, null);
  await settle();
  posts[1]!.answer("7");
  await settle();
  assert.deepEqual([posts[1]!.ids, form.get().sent], [["a"], "7"]);
});

for (const [what, end, told] of [
  ["it fails", () => posts[0]!.fail(OFFLINE), { ...NOT_SENT, error: OFFLINE }],
  ["it is sent", () => posts[0]!.answer("7"), SENT],
] as const)
  test(`${what} when the next page is already loading: a line says it again, but not to somebody who had time to read it`, async (t) => {
    t.mock.timers.enable({ apis: ["Date"] });
    for (const [stays, lines] of [[1_000, [told]], [2_000, []]] as const) {
      stopSending();
      posts = [];
      const form = open();
      const leave = form.show();
      void form.send(message);
      await settle();
      end();
      await settle();
      assert.deepEqual(outcomes.get(), [], "the form says it");
      t.mock.timers.tick(stays);
      leave();
      assert.deepEqual(outcomes.get(), lines, `${stays} ms`);
      form.show()();
      assert.ok(outcomes.get().length <= 1, "back for a moment: not twice");
    }
  });

test("it fails behind a dialog: nobody can read that until the dialog closes", async (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  const told = { ...NOT_SENT, error: OFFLINE };
  for (const [closes, stays, lines] of [[false, 60_000, [told]], [true, 1_000, [told]], [true, 2_000, []]] as const) {
    stopSending();
    posts = [];
    const form = open();
    const leave = form.show();
    void form.send(message);
    await settle();
    const [closeDialog, closePicture] = [cover(), cover()];
    posts[0]!.fail(OFFLINE);
    await settle();
    t.mock.timers.tick(60_000);
    closePicture();
    t.mock.timers.tick(60_000);
    if (closes) closeDialog();
    t.mock.timers.tick(stays);
    leave();
    assert.deepEqual(outcomes.get(), lines, `${closes ? "closed" : "open"}, ${stays} ms`);
    if (!closes) closeDialog();
  }
});

test("no line about what somebody closed, sends again or signed out of", async () => {
  const ends: Record<string, (form: ReturnType<typeof open>, leave: () => void) => void> = {
    "closed it": (form, leave) => (form.seen(), leave()),
    "sends the next one": (form, leave) => (void form.send(message), leave()),
    "signed out": (_, leave) => (stopSending(), leave()),
  };
  for (const [what, end] of Object.entries(ends)) {
    const form = open(`reply.${what}`);
    const leave = form.show();
    void form.send(message);
    await settle();
    posts.at(-1)!.answer("7");
    await settle();
    end(form, leave);
    assert.deepEqual(outcomes.get(), [], what);
  }
});

test("a picture that did not make it goes along again when Send is pressed again", async () => {
  const form = open();
  form.show();
  form.add([file("a"), file("b")]);
  void form.send(message);
  await settle();
  trips[0]!.fail(OFFLINE);
  await settle();
  assert.deepEqual([form.get().uploads.map((u) => u.error), form.get().phase], [[OFFLINE, undefined], "pictures"]);
  trips[1]!.arrive();
  await settle();
  assert.deepEqual([(form.get().error as { code: string }).code, form.get().phase, posts.length, names(form)], ["picture_failed", null, 0, ["b"]]);
  assert.deepEqual(outcomes.get(), [], "the form says it");
  assert.equal(losesSomething(), false, "nothing gets lost any more");

  void form.send(message);
  await settle();
  trips[2]!.arrive();
  await settle();
  assert.deepEqual(posts[0]!.ids, ["b", "a"]);
});

test("the reason goes away with what it is about", async () => {
  const repairs: Record<string, (form: ReturnType<typeof open>) => void> = {
    "the picture is sent again": (form) => form.retry(form.get().uploads[0]!),
    "it is taken away": (form) => form.cancel(form.get().uploads[0]!),
    "one that the server no longer has is taken away": (form) => form.remove({ id: "b" }),
  };
  for (const [what, repair] of Object.entries(repairs)) {
    trips = [];
    const form = open(`reply.${what}`);
    form.show();
    form.add([file("a"), file("b")]);
    void form.send(message);
    await settle();
    trips[0]!.fail(OFFLINE);
    await settle();
    trips[1]!.arrive();
    await settle();
    assert.ok(form.get().error, what);
    repair(form);
    assert.equal(form.get().error, null, what);
    await settle();
  }
});

test("changing something while a picture is on its way calls the sending off", async () => {
  const changes: Record<string, (form: ReturnType<typeof open>) => void> = {
    "another reader": (form) => form.change({ mode: "note" }),
    "one more picture": (form) => form.add([file("c")]),
    "opening the camera": (form) => form.willAdd(),
    "stopping a picture": (form) => form.cancel(form.get().uploads[0]!),
    "taking a picture away": (form) => form.remove({ id: "a" }),
  };
  for (const [what, change] of Object.entries(changes)) {
    trips = [];
    const form = open(`reply.${what}`);
    form.show();
    form.change({ mode: "reply", body: "Hi" });
    form.add([file("a"), file("b")]);
    void form.send(message);
    await settle();
    trips[0]!.arrive();
    await settle();
    change(form);
    assert.deepEqual([form.get().phase, form.get().calledOff], [null, true], what);
    for (const trip of trips) trip.arrive();
    await settle();
    for (const trip of trips) trip.arrive();
    await settle();
    assert.deepEqual([posts.length, form.get().phase], [0, null], `${what}: nothing leaves by itself`);

    void form.send(message);
    assert.equal(form.get().calledOff, false);
    await settle();
    assert.deepEqual(posts.pop()!.ids, { "another reader": ["a", "b"], "one more picture": ["a", "b", "c"], "opening the camera": ["a", "b"], "stopping a picture": ["a"], "taking a picture away": ["b"] }[what], what);
  }
  assert.deepEqual(removed, ["a"]);
});

test("closing the dialog that it is in calls it off as well, and leaves nothing to say", async () => {
  const form = open();
  const leave = form.show();
  form.change({ mode: "reply", body: "The cable was loose" });
  form.add([file("a")]);
  void form.send(message);
  await settle();
  form.callOff();
  trips[0]!.arrive();
  await settle();
  assert.deepEqual([posts.length, form.get().phase, form.get().calledOff], [0, null, false]);
  assert.deepEqual([form.get().draft.body, names(form)], ["The cable was loose", ["a"]], "it is there for later");

  void form.send(message);
  await settle();
  form.callOff();
  assert.equal(form.get().phase, "message", "too late");
  posts[0]!.fail(OFFLINE);
  await settle();
  form.callOff();
  assert.equal(form.get().error, null, "they have read it");
  leave();
  tellInterrupted(1);
  assert.deepEqual(outcomes.get(), []);
});

test("what is no change does not call it off", async () => {
  const form = open();
  form.show();
  form.change({ mode: "reply", body: "Hi" });
  form.add([file("a"), file("b")]);
  void form.send(message);
  await settle();
  trips[0]!.fail(OFFLINE);
  await settle();
  form.change({ mode: "reply" });
  form.add([file("report.pdf", "application/pdf")]);
  assert.equal(form.get().remark, "onlyImages");
  form.retry(form.get().uploads[0]!);
  assert.deepEqual([form.get().phase, form.get().calledOff], ["pictures", false]);
  trips[1]!.arrive();
  await settle();
  trips[2]!.arrive();
  await settle();
  assert.deepEqual(posts[0]!.ids, ["b", "a"]);
});

test("nothing changes any more in a message that is on its way", async () => {
  const form = open();
  form.show();
  form.change({ mode: "reply", body: "Hi" });
  form.add([file("a")]);
  void form.send(message);
  await settle();
  trips[0]!.arrive();
  await settle();
  const before = form.get();
  form.change({ mode: "note" });
  form.add([file("b"), file("c.pdf", "application/pdf")]);
  form.remove({ id: "a" });
  assert.equal(form.get(), before);
  assert.deepEqual(removed, []);
  posts[0]!.fail(OFFLINE);
  await settle();
  form.remove({ id: "a" });
  assert.deepEqual([names(form), removed], [[], ["a"]]);
});

test("two forms at the same time", async () => {
  const [report, reply] = [open("report"), open("reply.7")];
  for (const form of [report, reply]) {
    const leave = form.show();
    form.change({ body: "Hi" });
    form.add([file(form === report ? "a" : "b")]);
    void form.send(message);
    leave();
  }
  await settle();
  assert.deepEqual(trips.map((t) => t.name), ["a", "b"], "one does not wait for the other");
  trips[1]!.arrive();
  await settle();
  assert.deepEqual([report.get().phase, reply.get().phase], ["pictures", "message"]);
  posts[0]!.answer("7");
  trips[0]!.fail(OFFLINE);
  await settle();
  const lines = outcomes.get();
  assert.deepEqual(lines.map((o) => [o.form, !!o.error]), [["1.reply.7", false], ["1.report", true]]);
  open("reply.8").show();
  assert.deepEqual(outcomes.get(), lines, "a form only takes over its own line");
  report.show();
  assert.deepEqual(outcomes.get().map((o) => o.form), ["1.reply.7"], "what was sent goes away by itself");
});

test("whether a message is on its way, also for other tabs: a picture without a message does not count", async () => {
  const held: string[] = [];
  const request = async (name: string, _how: unknown, work: () => Promise<unknown>) => {
    held.push(name);
    await work();
    held.pop();
  };
  Object.defineProperty(navigator, "locks", { configurable: true, value: { request, query: async () => ({ held: [] }) } });
  const form = open();
  form.add([file("a")]);
  await settle();
  assert.deepEqual([losesSomething(), await isMessageOut(), held], [true, false, []]);
  void form.send(message);
  assert.deepEqual([await isMessageOut(), held], [true, ["rond.sending"]]);
  trips[0]!.arrive();
  await settle();
  assert.deepEqual([await isMessageOut(), held], [true, ["rond.sending"]]);
  posts[0]!.answer("7");
  await settle();
  assert.deepEqual([await isMessageOut(), held], [false, []]);
});

test("what somebody would miss when the page loads itself again, and what is still there after it", async () => {
  const form = open();
  const leave = form.show();
  form.change({ body: "Look at this" });
  assert.equal(holdsSomething(), false, "the text is in the drafts");
  form.add([file("a")]);
  await settle();
  assert.equal(holdsSomething(), true);
  trips[0]!.fail(OFFLINE);
  await settle();
  assert.deepEqual([losesSomething(), holdsSomething()], [false, true], "a picture that did not arrive is only here");
  form.retry(form.get().uploads[0]!);
  await settle();
  trips[1]!.arrive();
  await settle();
  assert.equal(holdsSomething(), false, "now it is with the text");
  leave();
  void form.send(message);
  await settle();
  assert.equal(holdsSomething(), true);
  posts[0]!.answer("7");
  await settle();
  assert.deepEqual([outcomes.get(), holdsSomething()], [[SENT], true]);
  dismiss(() => true);
  assert.equal(holdsSomething(), false);
  let answer = (_: Response) => {};
  globalThis.fetch = () => new Promise((done) => (answer = done));
  const change = put("/api/auth/profile", {});
  assert.equal(holdsSomething(), true, "a dialog that saves something can have been left as well");
  answer(new Response("{}"));
  await change;
  assert.equal(holdsSomething(), false);
});

test("signing out stops everything, and what comes in after that changes nothing", async () => {
  const [report, reply] = [open("report"), open("reply.7")];
  report.add([file("a")]);
  void report.send(message);
  reply.change({ body: "Hi" });
  void reply.send(message);
  await settle();
  assert.ok(losesSomething());
  const before = [report.get(), reply.get()];

  clearDrafts();
  stopSending();
  assert.deepEqual([trips[0]!.stopped(), losesSomething()], [true, false]);
  clearDrafts(2); // the next one is in
  posts[0]!.answer("7");
  await settle();
  assert.deepEqual([report.get(), reply.get()], before);
  assert.deepEqual([posts.length, followed, outcomes.get(), Object.keys(sessionStorage)], [1, [], [], []]);
  assert.deepEqual([open("reply.7", 1).get().draft, open("reply.7", 2).get().draft], [EMPTY, EMPTY]);

  // The same for what fails, and for a picture that comes in at the very last moment.
  const form = open("reply.7", 2);
  form.add([file("b")]);
  await settle();
  trips[1]!.arrive();
  stopSending();
  await settle();
  assert.deepEqual([names(open("reply.7", 2)), Object.keys(sessionStorage)], [[], []]);
  const other = open("reply.8", 2);
  void other.send(message);
  await settle();
  stopSending();
  posts[1]!.fail(OFFLINE);
  await settle();
  assert.deepEqual(outcomes.get(), []);

  // Nor does the next one read how it ended.
  void open("reply.9", 2).send(message);
  await settle();
  posts[2]!.answer("9");
  await settle();
  assert.equal(outcomes.get().length, 1);
  stopSending();
  assert.deepEqual(outcomes.get(), []);
});

test("after a reload the text and the pictures that had arrived are there", async () => {
  const form = open();
  form.change({ mode: "reply", body: "Hi" });
  form.add([file("a"), file("b")]);
  void form.send(message);
  await settle();
  trips[0]!.arrive();
  await settle();
  stopSending(); // what is in the memory of the page is gone
  assert.deepEqual(open().get(), { draft: { mode: "reply", body: "Hi", attachments: [{ id: "a" }] }, uploads: [], remark: null, phase: null, error: null, calledOff: false, sent: null });
});

test("something else than a message has its own words for when it was not sent, also after a reload", async () => {
  const failed = { text: "ticket.notClosed", link: "tickets.view" };
  void open().send({ ...message, failed });
  await settle();
  posts[0]!.fail(OFFLINE);
  await settle();
  assert.deepEqual(outcomes.get(), [{ ...NOT_SENT, ...failed, error: OFFLINE }]);
  stopSending();
  tellInterrupted(1);
  assert.deepEqual(outcomes.get().map(({ error, ...line }) => line), [{ ...NOT_SENT, ...failed }]);
});

test("the page went while a message was on its way: whoever is back hears it, once", async () => {
  const gone = open();
  void gone.send(message);
  await settle();
  stopSending();
  tellInterrupted(1);
  const [{ error, ...line }] = outcomes.get() as [{ error: { code: string } }];
  assert.deepEqual([line, error.code], [NOT_SENT, "interrupted"]);
  const form = open();
  form.show();
  assert.deepEqual([form.get().error, form.isNews(), outcomes.get()], [error, true, []], "at the form itself, the form says it");
  stopSending();
  tellInterrupted(1);
  assert.deepEqual(outcomes.get(), []);
});

test("the session was over, so a picture or the message failed: whoever signs in again hears it", async () => {
  const ends: Record<string, () => void> = {
    picture: () => trips.at(-1)!.fail(new ApiError(401, "unauthorized", "")),
    message: () => (trips.at(-1)!.arrive(), setImmediate(() => posts.at(-1)!.fail(new ApiError(401, "unauthorized", "")))),
  };
  for (const [what, end] of Object.entries(ends)) {
    const form = open(`reply.${what}`);
    form.show();
    form.add([file("a")]);
    void form.send(message);
    await settle();
    end();
    await settle();
    await settle();
    assert.ok(form.get().error, what);
    stopSending();
    tellInterrupted(1);
    assert.deepEqual(outcomes.get().map((o) => o.form), [`1.reply.${what}`]);
  }
});

test("the page went after it was sent, or after somebody changed something: nothing to tell", async () => {
  const ends: Record<string, (form: ReturnType<typeof open>) => Promise<void> | void> = {
    sent: () => trips.at(-1)!.arrive(),
    "called off": (form) => form.change({ mode: "note" }),
    "changed after it failed": async (form) => {
      trips.at(-1)!.fail(OFFLINE);
      await settle();
      form.cancel(form.get().uploads[0]!);
    },
  };
  for (const [what, end] of Object.entries(ends)) {
    const form = open(`reply.${what}`);
    form.show();
    form.add([file("a")]);
    void form.send(message);
    await settle();
    await end(form);
    await settle();
    posts.pop()?.answer("7");
    await settle();
    assert.equal(form.get().phase, null, what);
    stopSending();
    tellInterrupted(1);
    assert.deepEqual(outcomes.get(), [], what);
  }
});

test("on the page twice for a moment, as React does it in development, still counts as there", async () => {
  const form = open();
  form.show()();
  const leave = form.show();
  void form.send(message);
  await settle();
  posts[0]!.answer("7");
  await settle();
  assert.deepEqual([form.get().sent, outcomes.get()], ["7", []]);
  leave();
  assert.equal(form.get().sent, null);
});

test("a dialog shows the same form as the box behind it: it is there until both are gone", async () => {
  const form = open();
  const leave = form.show();
  form.show()(); // the dialog, opened and closed
  void form.send(message);
  await settle();
  posts[0]!.answer("7");
  await settle();
  assert.deepEqual([form.get().sent, outcomes.get()], ["7", []], "the box says it");
  leave();
  assert.equal(form.get().sent, null);
});

test("settings that were not saved: the page asks before it goes, and nobody else finds them", () => {
  unsaved.set("/api/settings/mail", { host: "mail.example.com" });
  assert.deepEqual([losesSomething(), holdsSomething()], [true, true]);
  stopSending();
  assert.deepEqual([losesSomething(), holdsSomething(), unsaved.size], [false, false, 0]);
});

test("at most six pictures, and what there is to say about the files", () => {
  const form = open();
  form.show();
  form.add([file("IMG_1.HEIC", ""), file("moving.gif", "image/gif")]);
  assert.deepEqual([form.get().uploads.length, form.get().remark], [2, "gif"]);
  form.add(["1", "2", "3", "4", "5"].map((name) => file(name)));
  assert.deepEqual([form.get().uploads.length, form.get().remark], [6, "tooMany"]);
  form.cancel(form.get().uploads[5]!);
  assert.equal(form.get().remark, null);
  form.add([file("notes.txt", "text/plain"), file("6")]);
  assert.deepEqual([form.get().uploads.length, form.get().remark], [6, "onlyImages"]);
});

test("a change that the server has not confirmed counts until it is, or until somebody else sits down", async () => {
  let done!: () => void;
  untilConfirmed(new Promise<void>((yes) => (done = yes)));
  assert.deepEqual([losesSomething(), holdsSomething(), await isMessageOut()], [true, true, true]);
  done();
  await settle();
  assert.equal(losesSomething(), false);
  untilConfirmed(new Promise(() => undefined));
  stopSending();
  assert.equal(losesSomething(), false);
});

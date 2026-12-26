/** Reading the mailbox: on, off and why, what happens when Microsoft does not answer, and what administrators hear about that. */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { inside, outside, put } from "../../../packages/platform/test/mail-lines.ts";
import { received } from "../../../packages/platform/test/mailbox-mock.ts";
import { smtpMockConfig, startSmtpMock } from "../../../packages/platform/test/smtp-mock.ts";
import { ok, refused, report, type Somebody } from "./helpers.ts";
import { BOX, MailWorld, type Page } from "./mailbox-world.ts";

let w: MailWorld;
let jan: Somebody;
test.beforeEach(async () => {
  w = await MailWorld.start();
  jan = w.person("jan", [], "nl");
  w.person("fixer", ["fixer"]);
});
test.afterEach(() => w.stop());

const turnOn = (body: object = { categoryId: 1 }) => w.admin("POST", "/api/settings/mailbox/on", body);
const turnOff = () => ok<Page>(w.admin("POST", "/api/settings/mailbox/off"));
/** The mails to administrators. */
const alerts = () => w.graph.mails.map(({ raw }) => received(raw)).filter(({ to }) => to === "alerts@example.com");
const LIST = /\/messages\?/;
const MAIL = /\/messages\/[^/]+\?/;
/** The clock of Rond and of Exchange, in minutes from now or at a moment. */
function clock({ mock }: TestContext) {
  mock.timers.enable({ apis: ["Date"], now: Date.now() });
  return (to: number | string) => mock.timers.setTime(typeof to === "string" ? Date.parse(to) : Date.now() + to * 60_000);
}
/** The sign-in with Microsoft can only be without a domain while it is off, and then somebody else has to be able to get in. */
const noDomain = () => {
  w.db.prepare("UPDATE users SET roles = '[\"admin\"]' WHERE id = 1").run();
  w.t.p.sso.saveConfig({ enabled: false, allowedDomains: [] });
};
const minutesTo = (moment: unknown) => Math.round((Date.parse(moment as string) - Date.now()) / 60_000);

test("turning it on: when something is not right it says what, and nothing changes", async () => {
  const before = await w.page();
  assert.deepEqual(before, {
    address: BOX, state: "off", off: "never", error: null, nextAt: null, lastOkAt: null, failingSince: null, startAt: null, inbox: null, othersClosed: null,
    categoryId: null, own: [], domains: ["example.com"], check: 0, other: 0, lastMail: null, allUnsure: false, alerts: true,
  });
  const { sso, mail } = w.t.p;
  await refused(turnOn({}), 400, "category_unknown");
  await ok(w.admin("PUT", "/api/settings/categories/2", { archived: true }));
  await refused(turnOn({ categoryId: 2 }), 400, "category_unknown");
  noDomain();
  await refused(turnOn(), 409, "mailbox_needs_domain");
  sso.saveConfig({ enabled: true, allowedDomains: ["example.com"] });
  for (const other of [{ enabled: false }, { enabled: true, via: "smtp", host: "mail.example.com", fromAddress: BOX }]) {
    mail.saveConfig(other);
    await refused(turnOn(), 409, "mailbox_needs_microsoft");
    assert.equal((await w.page()).address, null);
  }
  mail.saveConfig({ via: "microsoft" });
  assert.deepEqual(w.box.asked, [], "for all of that nobody has to ask Microsoft");
  for (const [says, status, code] of [["ErrorGroupIsUsedInNonGroupURI", 400, "mailbox_missing"], ["ErrorInvalidUser", 400, "mailbox_missing"], ["ErrorInternalServerError", 502, "mailbox_unreachable"]] as const) {
    w.box.play(/\/inbox\?/, says);
    await refused(turnOn(), status, code);
  }
  assert.deepEqual(await w.page(), before);
});

test("turning it on: whether the app can open other mailboxes too, and where that comes from", async () => {
  const ALEX = "alex@example.com";
  const everybody = ["Mail.Read"];
  const cases: { all?: boolean; roles?: string[]; exists?: boolean; policy?: boolean; expect: string | boolean | null }[] = [
    { exists: true, expect: true },
    { all: true, exists: true, expect: "exchange" },
    { all: true, expect: null }, // that administrator has no mailbox, so nobody can tell
    { roles: everybody, exists: true, expect: "entra" },
    { roles: everybody, expect: "entra" },
    { roles: everybody, exists: true, policy: true, expect: true }, // an old access policy keeps the others closed
  ];
  for (const [n, { all, roles = [], exists, policy, expect }] of cases.entries()) {
    w.graph.claims = { roles };
    w.t.p.sso.saveConfig({ clientSecret: `another ${n}` }); // so this needs another token
    Object.assign(w.graph.mailbox, { open: all ? "all" : [BOX], others: exists ? [ALEX] : [], known: null, plays: [] });
    if (policy) w.box.play(/\/users\/alex@/, "ErrorAccessDenied");
    const { status, body } = await turnOn();
    if (typeof expect === "string") assert.deepEqual([status, body, (await w.page()).state], [400, { error: "mailbox_too_wide", message: expect }, "off"], `case ${n}`);
    else assert.deepEqual([status, body.state, body.othersClosed], [200, "ok", expect], `case ${n}`);
    await turnOff();
  }
  // Somebody signs in with the address of the mailbox itself. That one is open, and has to be.
  w.graph.claims = {};
  w.t.p.sso.saveConfig({ clientSecret: "the last one" });
  w.db.prepare("UPDATE users SET email = ? WHERE id = ?").run(BOX.toUpperCase(), w.admin.id);
  assert.deepEqual([(await w.on()).othersClosed, w.box.mistakes], [null, []]);
});

test("Microsoft does not let Rond in yet: it waits, and the first look that works does the rest", async (context) => {
  const go = clock(context);
  w.box.open = [];
  for (let n = 0; n < 200; n++) w.box.deliver({ at: Date.now() - 3600_000 - n * 1000 });
  const page = await w.on();
  assert.deepEqual([page.state, page.error, page.off, page.inbox, page.othersClosed, page.failingSince, minutesTo(page.nextAt)], ["waiting", "mailbox_denied", null, null, null, page.startAt, 1]);
  assert.equal((await ok<{ mailbox: string | null }>(jan("GET", "/api/categories"))).mailbox, null, "nobody is told to mail yet");
  for (const minutes of [1, 35, 35]) {
    go(minutes);
    assert.equal(minutesTo((await w.look()).nextAt), 35, "Exchange remembers it for as long as somebody keeps asking");
  }
  w.box.open = [BOX];
  w.box.deliver();
  w.box.asked = [];
  go(35);
  const now = await w.look();
  assert.deepEqual([now.state, now.error, now.failingSince, now.inbox, now.othersClosed, minutesTo(now.nextAt)], ["ok", null, null, 201, true, 1]);
  assert.deepEqual(w.became(), ["ticket #1"], "and nothing from before it was turned on");
  assert.match(w.box.asked[1]!, /^\/users\/alex@example\.com\//, "whether the others are closed comes before the first mail");
  assert.deepEqual(alerts(), []);
});

test("the app can open other mailboxes too, and that shows later: reading goes off before the first mail", async (context) => {
  const go = clock(context);
  // Not yet when somebody turned it on.
  w.box.open = [];
  await w.on();
  Object.assign(w.graph.mailbox, { open: "all", others: ["alex@example.com"] });
  w.box.deliver();
  go(35);
  await w.look();
  const page = await w.page();
  assert.deepEqual([page.state, page.off, page.nextAt, w.became()], ["off", "tooWide", null, []]);
  assert.equal(alerts()[0]!.subject, "[Rond] Rond has stopped reading the mailbox / Rond leest de mailbox niet meer");
  assert.equal(w.box.asked.filter((url) => MAIL.test(url) || LIST.test(url)).length, 0);

  // Or somebody adds a permission in Entra. That is in the next token, and nobody has to ask Microsoft for it.
  w.box.open = [BOX];
  go(120);
  await w.on();
  await w.mail();
  w.graph.claims = { roles: ["Mail.Read"] };
  await w.look();
  assert.equal((await w.page()).state, "ok");
  w.box.deliver();
  go(60);
  await w.look();
  assert.deepEqual([(await w.page()).off, w.became(), alerts().length], ["tooWide", ["ticket #1"], 2]);
});

test("Microsoft does not answer: Rond waits longer every time, and administrators hear it once after an hour, and when it works again", async (context) => {
  const go = clock(context);
  await w.on();
  w.box.play(LIST, [503], 9);
  const seen: unknown[] = [];
  for (let n = 0; n < 9; n++) {
    const { nextAt, state, error } = await w.look();
    seen.push([minutesTo(nextAt), state, alerts().length]);
    assert.equal(error, "mailbox_unreachable");
    go(nextAt as string);
  }
  assert.deepEqual(seen, [[1, "ok", 0], [2, "ok", 0], [5, "ok", 0], [10, "ok", 0], [15, "failing", 0], [15, "failing", 0], [15, "failing", 0], [15, "failing", 1], [15, "failing", 1]]);
  const page = await w.look();
  assert.deepEqual([page.state, page.error, page.failingSince, minutesTo(page.nextAt)], ["ok", null, null, 1]);
  await w.look();
  const [down, up] = alerts();
  assert.deepEqual([down!.subject, up!.subject, alerts().length], ["[Rond] Rond cannot read the mailbox / Rond kan de mailbox niet lezen", "[Rond] Rond can read the mailbox again / Rond kan de mailbox weer lezen", 2]);
  for (const part of ["Nothing gets lost", "Er gaat niets verloren", "https://rond.example.com/settings/mailbox", BOX]) assert.ok(down!.text.includes(part), part);
});

test("how long Rond waits: what Microsoft asks for counts, but never more than an hour, and a refusal has its own time", async ({ mock }) => {
  await w.on();
  const after = async (...how: Parameters<typeof w.box.play>) => {
    w.box.play(...how);
    const { error, nextAt } = await w.look();
    return [error, minutesTo(nextAt)];
  };
  const busy = (seconds: string) => after(LIST, [429, { error: { code: "ApplicationThrottled" } }, { "retry-after": seconds }]);
  assert.deepEqual(await busy("9"), ["mailbox_unreachable", 1]);
  assert.deepEqual(await busy("1200"), ["mailbox_unreachable", 20]);
  assert.deepEqual(await busy("86400"), ["mailbox_unreachable", 60]);
  assert.deepEqual(await after(LIST, "ErrorAccessDenied"), ["mailbox_denied", 1]);
  assert.deepEqual(await after(LIST, "ErrorAccessDenied"), ["mailbox_denied", 35]);
  assert.deepEqual(await after(LIST, "ErrorAccessDenied"), ["mailbox_denied", 35]);
  const list = mock.method(w.t.p.mail.graph, "list");
  w.t.p.mail.repaired();
  await w.page();
  assert.equal(list.mock.callCount(), 0, "or Exchange begins to count again");
  list.mock.restore();
  assert.deepEqual(await after(LIST, [502]), ["mailbox_unreachable", 1]);
  // Something is wrong in Rond itself: then it does not say that all is well.
  mock.method(w.t.p.mail.graph, "list", () => {
    throw new TypeError();
  }, { times: 1 });
  assert.deepEqual([(await w.look()).error, w.box.plays.some((one) => one.times > 0)], ["mailbox_unreachable", false]);
  noDomain();
  w.box.asked = [];
  assert.deepEqual(await after(LIST, [502]), ["mailbox_needs_domain", 5]);
  assert.deepEqual(w.box.asked, [], "everybody would be a stranger, so it does not even look");
  w.box.plays = [];
});

test("the secret has ended: that is said, no attempt of a mail is used up, and with another one Rond goes on by itself", async (context) => {
  const go = clock(context);
  await w.on();
  w.box.deliver();
  const tries = () => w.db.prepare("SELECT tries, next_try_at AS nextTryAt FROM mail_in").all().map((row) => ({ ...row }));
  for (const [says, error] of [["ApplicationThrottled", "mailbox_unreachable"], ["ErrorAccessDenied", "mailbox_denied"]] as const) {
    w.box.play(MAIL, says);
    assert.equal((await w.look()).error, error);
    assert.deepEqual(tries(), [{ tries: 0, nextTryAt: null }], "that is not the fault of this mail");
  }
  go(120);
  w.graph.loginSays = [401, { error: "invalid_client", error_description: "AADSTS7000222: The provided client secret keys for app are expired. Trace ID: 1" }];
  assert.equal((await w.look()).error, "mail_app_secret");
  assert.deepEqual(tries(), [{ tries: 0, nextTryAt: null }]);
  w.graph.loginSays = null;
  await ok(w.admin("PUT", "/api/settings/sso", { clientSecret: "a new one" }));
  await w.until(() => w.became()[0] === "ticket #1");
  assert.equal((await w.page()).error, null);
});

test("Microsoft goes away halfway the mails: the round stops, and a mail that always ends like that is not in the way of the others", async (context) => {
  const go = clock(context);
  await w.on();
  const slow = w.box.deliver({ subject: "Slow" });
  w.box.play(new RegExp(slow.id), [504], 99);
  w.box.deliver({ subject: "Good", at: Date.now() + 2000, visible: 0 });
  await w.look();
  assert.deepEqual([w.became(), w.box.asked.filter((url) => MAIL.test(url)).length], [["new", "new"], 1]);
  for (const minutes of [1, 2, 5, 15, 15]) {
    go(minutes);
    await w.look();
  }
  assert.deepEqual(w.became(), ["waiting unreadable", "ticket #1"]);
  assert.equal((await w.page()).error, null);
});

test("away for three days: everything comes in, the oldest first, and a report says when it was mailed", async (context) => {
  const go = clock(context);
  await w.on();
  const days = [1, 2, 3].map((day) => Date.now() + day * 24 * 60 * 60_000);
  for (const at of days.toReversed()) w.box.deliver({ at, subject: `Day ${days.indexOf(at) + 1}` });
  go(3 * 24 * 60 + 1);
  await w.look();
  const tickets = [await w.ticket(1), await w.ticket(2), await w.ticket(3)];
  assert.deepEqual(tickets.map((ticket) => [ticket.title, Date.parse(ticket.mail!.at)]), days.map((at, n) => [`Day ${n + 1}`, Math.floor(at / 1000) * 1000]));
});

test("a minute without news is one question and no work, and after a list that broke off Rond goes through all of it", async () => {
  await w.on();
  await w.look();
  const look = async () => {
    w.box.asked = [];
    await w.look();
    return w.box.asked.length;
  };
  assert.equal(await look(), 1);
  w.box.asked = [];
  await Promise.all([w.look(), w.look()]);
  assert.equal(w.box.asked.length, 1, "never two at once");
  // One of a colleague, below a page full of strangers.
  w.box.deliver({ at: Date.now() - 60_000, visible: 0, subject: "Old" });
  w.db.prepare("UPDATE settings SET value = json_set(value, '$.startAt', '2020-01-01T00:00:00.000Z') WHERE key = 'mailIn'").run();
  const now = Date.now();
  for (let n = 0; n < 60; n++) w.box.deliver({ from: `spam${n}@example.net`, headers: outside, at: now });
  w.box.play(/\$skip=/, "cut");
  assert.equal((await w.look()).error, "mailbox_unreachable");
  assert.deepEqual([w.count("mail_in"), w.count("mail_in WHERE state = 'new'")], [50, 0]);
  await w.look();
  assert.equal(w.count("tickets"), 1);
  const lastNumber = () => w.db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'mail_in'").get();
  const before = lastNumber();
  assert.equal(await look(), 1);
  assert.deepEqual(lastNumber(), before);
});

test("a mail that shows itself when there are more than fifty after it is found within a day", async (context) => {
  const go = clock(context);
  await w.on();
  w.box.deliver({ visible: Date.now() + 60_000 });
  for (let n = 0; n < 60; n++) w.box.deliver({ from: `spam${n}@example.net`, headers: outside, at: Date.now() + 1000, visible: 0 });
  await w.look();
  go(2);
  await w.look();
  assert.equal(w.count("tickets"), 0);
  go(24 * 60);
  // Microsoft can give smaller pages than Rond asks for, and all in the first ones is known.
  const { graph } = w.t.p.mail;
  const list = graph.list.bind(graph);
  context.mock.method(graph, "list", async function* (...how: Parameters<typeof list>) {
    for await (const page of list(...how)) for (let n = 0; n < page.length; n += 20) yield page.slice(n, n + 20);
  }, { times: 1 });
  await w.look();
  assert.equal(w.count("tickets"), 1);
});

test("somebody changes something while Microsoft is thinking", async ({ mock }) => {
  const { graph } = w.t.p.mail;
  const meanwhile = (what: () => unknown) =>
    mock.method(graph, "inbox", async () => {
      what();
      return { total: 0 };
    }, { times: 1 });
  meanwhile(() => w.t.p.mail.saveConfig({ mailbox: "rond@example.com" }));
  await refused(turnOn(), 409, "mailbox_needs_microsoft");
  w.t.p.mail.saveConfig({ mailbox: BOX });
  meanwhile(() => w.db.prepare("UPDATE categories SET archived = 1 WHERE id = 1").run());
  await refused(turnOn(), 400, "category_unknown");
  assert.equal((await w.page()).off, "never");

  // Turned off while Rond reads a mail: it stays in the mailbox.
  await w.on({ categoryId: 2 });
  await w.look();
  const read = graph.read.bind(graph);
  mock.method(graph, "read", async (mailbox: string, id: string) => {
    const mail = await read(mailbox, id);
    await turnOff();
    return mail;
  }, { times: 1 });
  w.box.deliver();
  w.box.deliver();
  const warned = mock.method(w.t.p.ctx.log, "warn");
  await w.look();
  assert.deepEqual([w.count("tickets"), w.count("mail_in WHERE state != 'quiet'"), (await w.page()).off], [0, 0, "byHand"]);
  assert.equal(warned.mock.callCount(), 0, "nothing is wrong with that mail");

  // And turned off while Rond waits for the list, or off and on again: then it does not even write down what is in it.
  await w.on({ categoryId: 2 });
  await w.look();
  const list = graph.list.bind(graph);
  for (const what of [() => w.on({}), turnOff]) {
    w.box.deliver();
    let lastOkAt: unknown;
    mock.method(graph, "list", async function* (...how: Parameters<typeof list>) {
      for await (const page of list(...how)) {
        await turnOff();
        ({ lastOkAt } = await what());
        yield page;
      }
    }, { times: 1 });
    await w.look();
    assert.deepEqual([w.count("tickets"), w.count("mail_in"), (await w.page()).lastOkAt], [0, 2, lastOkAt]);
  }
});

test("a look that takes long: whoever pressed the button gets an answer, and it goes on without them", async ({ mock }) => {
  await w.on();
  await w.look();
  let go = () => {};
  const { graph } = w.t.p.mail;
  const read = graph.read.bind(graph);
  mock.method(graph, "read", async (...how: Parameters<typeof read>) => {
    await new Promise<void>((resolve) => (go = resolve));
    return read(...how);
  }, { times: 1 });
  w.box.deliver();
  mock.timers.enable({ apis: ["setTimeout"] });
  const pressed = ok<Page>(w.admin("POST", "/api/settings/mailbox/look"));
  while (w.became().length === 0) await new Promise(setImmediate);
  mock.timers.tick(20_000);
  assert.deepEqual([(await pressed).state, w.became()], ["ok", ["new"]]);
  mock.timers.reset();
  go();
  await w.look();
  assert.deepEqual(w.became(), ["ticket #1"]);
});

test("Rond stops while it is reading: it finishes what it is busy with, and the rest comes after the start", async () => {
  await w.on();
  for (let n = 0; n < 5; n++) w.box.deliver({ subject: `Mail ${n}`, files: [{ name: "a.pdf", bytes: Buffer.from("a") }] });
  w.t.p.mail.repaired();
  void w.admin("POST", "/api/settings/mailbox/look");
  await w.until(() => w.count("tickets") > 0);
  await w.restart();
  assert.ok(w.count("tickets") < 5);
  await w.look();
  assert.deepEqual([w.count("tickets"), w.count("attachments"), w.count("attachments WHERE ticket_id IS NULL"), w.count("mail_in WHERE state = 'ticket'")], [5, 5, 0, 5]);
});

test("a restart: what waits goes on, the moment of the next look stays, and nothing comes in twice", async (context) => {
  const go = clock(context);
  await w.on();
  await w.mail();
  w.box.play(MAIL, "ErrorInternalServerError");
  await w.mail({ subject: "Later" });
  w.box.play(LIST, "ErrorAccessDenied", 2);
  await w.look();
  const { nextAt } = await w.look();
  assert.equal(minutesTo(nextAt), 35);
  w.box.asked = [];
  await w.restart();
  assert.deepEqual([(await w.page()).nextAt, w.box.asked], [nextAt, []], "Exchange would begin the half hour again");
  go(35);
  await w.look();
  assert.deepEqual(w.became(), ["ticket #1", "ticket #2"]);
  await w.restart();
  await w.look();
  assert.deepEqual([w.count("tickets"), w.count("mail_in")], [2, 2]);
});

test("Rond looks by itself, once a minute, and asks nothing while it is off", async ({ mock }) => {
  mock.timers.enable({ apis: ["Date", "setInterval"], now: Date.now() });
  await w.restart(); // so the timer of Rond is the one of this test
  const pass = async (seconds: number) => {
    for (let n = 0; n < seconds; n += 5) {
      mock.timers.tick(5000);
      await new Promise(setImmediate);
    }
  };
  await pass(600);
  assert.deepEqual(w.box.asked, []);
  /** Without waiting for the timer. */
  const atOnce = async () => {
    for (let n = 0; n < 1000 && !w.box.asked.some((url) => LIST.test(url)); n++) await new Promise((resolve) => setTimeout(resolve, 1));
    assert.ok(w.box.asked.some((url) => LIST.test(url)));
    await w.look();
    w.box.asked = [];
  };
  await w.on();
  await atOnce();
  await ok(w.admin("PATCH", "/api/settings/mailbox", { own: ["studio@example.com"] }));
  await atOnce();
  w.box.deliver();
  await pass(55);
  assert.deepEqual(w.box.asked, []);
  await pass(10);
  await w.until(() => w.became()[0] === "ticket #1");
  // The clock of the server was years ahead when Rond wrote down the next moment.
  w.db.prepare("UPDATE settings SET value = json_set(value, '$.nextAt', '2999-01-01T00:00:00.000Z') WHERE key = 'mailInState'").run();
  w.box.deliver();
  await pass(5);
  await w.until(() => w.became()[1] === "ticket #2");
  await turnOff();
  w.box.asked = [];
  await pass(600);
  assert.deepEqual(w.box.asked, []);
});

test("off and on again: what came in meanwhile stays in the mailbox, and so does what was not done yet", async (context) => {
  const go = clock(context);
  await w.on();
  const { startAt } = await w.page();
  w.box.play(MAIL, "ErrorInternalServerError");
  await w.mail({ subject: "Not done yet" });
  w.box.play(MAIL, "ErrorInternalServerError");
  await w.mail({ headers: null, subject: "Waits" });
  go(1);
  await w.look();
  await w.mail({ headers: null, subject: "Waits" });
  assert.deepEqual(w.became(), ["ticket #1", "waiting unsure", "waiting unsure"]);
  w.box.play(MAIL, "ErrorInternalServerError");
  await w.mail({ subject: "Not done yet either" });
  const off = await turnOff();
  assert.deepEqual([off.state, off.off, off.nextAt, off.check], ["off", "byHand", null, 2]);
  assert.deepEqual({ ...w.db.prepare("SELECT state, reason, sender, subject FROM mail_in ORDER BY id DESC LIMIT 1").get() }, { state: "quiet", reason: null, sender: null, subject: null });
  assert.equal((await ok<{ mailbox: string | null }>(jan("GET", "/api/categories"))).mailbox, null);
  await w.look();
  w.box.deliver({ subject: "While it is off" });
  go(60);
  const page = await w.on({ own: ["studio@example.com"] }); // the category is still known
  assert.deepEqual([page.categoryId, page.own, minutesTo(page.startAt)], [1, ["studio@example.com"], 0]);
  assert.notEqual(page.startAt, startAt);
  await w.look();
  assert.equal(w.count("tickets"), 1);
  // Pressing it once more, for example in another tab, does not begin again.
  go(5);
  assert.equal((await w.on()).startAt, page.startAt);
});

test("Rond sends from another mailbox, or no longer through Microsoft 365: reading goes off, and begins again from now on", async (context) => {
  const go = clock(context);
  await w.on();
  await w.mail();
  const { startAt } = await w.page();
  w.t.p.mail.saveConfig({ mailbox: "rond@example.com" });
  Object.assign(w.box, { address: "rond@example.com", open: ["rond@example.com"], known: null });
  w.box.asked = [];
  w.box.deliver({ subject: "Of before" });
  go(5);
  const moved = await w.look();
  assert.deepEqual([moved.state, moved.off, moved.address, w.box.asked], ["off", "moved", "rond@example.com", []]);
  w.t.p.mail.saveConfig({ mailbox: BOX });
  assert.equal((await w.page()).off, "movedBack", "it does not go on by itself");
  w.t.p.mail.saveConfig({ mailbox: "rond@example.com" });
  const page = await w.on();
  assert.ok(page.startAt! > startAt!);
  await w.mail({ subject: "Of now" });
  assert.deepEqual([w.count("tickets"), (await w.ticket(2)).title], [2, "Of now"]);

  w.t.p.mail.saveConfig({ via: "smtp", host: "mail.example.com", fromAddress: "rond@example.com" });
  assert.deepEqual([(await w.page()).off, (await w.page()).address], ["movedAway", null]);
  // Off for a moment is not another mailbox: then it goes on when mail is on again.
  w.t.p.mail.saveConfig({ via: "microsoft" });
  await w.on();
  await w.look();
  w.t.p.mail.saveConfig({ enabled: false });
  assert.deepEqual([(await w.look()).error, (await w.page()).off], ["mailbox_needs_microsoft", null]);
  w.t.p.mail.saveConfig({ enabled: true });
  assert.equal((await w.look()).error, null);
});

test("a backup is put back: reading is off, and goes on where that backup was", async () => {
  await w.on();
  await w.mail({ subject: "Before" });
  const { startAt } = await w.page();
  w.graph.validRefresh.add("seed");
  const target = w.t.p.backup.saveTarget({ name: "cloud", protocol: "onedrive", enabled: true, config: { tenant: "contoso", clientId: "app-1", folder: "rond", account: "a", refreshToken: "seed" } });
  const backup = await w.t.p.backup.run(target, "full");
  await w.mail({ subject: "After" });
  await w.mail({ subject: "Also after" });
  const answers = received(w.graph.mails.findLast(({ raw }) => received(raw).to === "jan@example.com")!.raw);
  await w.t.p.backup.prepareRestore(target, backup.id);
  await w.restart();
  w.box.asked = [];
  const restored = await w.look();
  assert.deepEqual([restored.state, restored.off, restored.nextAt, w.box.asked, w.count("tickets")], ["off", "restored", null, [], 1]);
  assert.equal((await turnOff()).off, "restored", "somebody presses it in a tab that was still open");

  const page = await w.on();
  assert.deepEqual([page.off, page.startAt], [null, startAt]);
  await w.look();
  assert.deepEqual([w.count("tickets"), (await w.ticket(4)).title, (await w.ticket(5)).title], [3, "After", "Also after"], "with new numbers");
  assert.match(answers.subject, /^\[#3\] /);
  await w.mail({ answers: answers.messageId, subject: `RE: ${answers.subject}`, text: "Nog iets" });
  assert.equal(w.became().at(-1), "waiting whichReport", "Rond does not know that mail any more, and there is no number 3");
  // Off by hand after that is off by hand.
  assert.equal((await turnOff()).off, "byHand");
  assert.ok((await w.on()).startAt! > startAt!);
});

test("a backup is put back, and by now Rond sends from another mailbox: that begins from now on", async (context) => {
  const go = clock(context);
  await w.on();
  w.box.play(MAIL, "ErrorInternalServerError");
  await w.mail();
  const { startAt } = await w.page();
  w.db.exec("UPDATE settings SET value = json_set(value, '$.on', json('false'), '$.restoredAt', '2026-12-26T12:00:00Z') WHERE key = 'mailIn'"); // as the platform does it
  Object.assign(w.box, { address: "rond@example.com", open: ["rond@example.com"], known: null });
  w.t.p.mail.saveConfig({ mailbox: "rond@example.com" });
  go(5);
  assert.notEqual((await w.on()).startAt, startAt);
  assert.deepEqual(w.became(), ["quiet"], "that one is in the other mailbox");
});

test("something waits for an administrator: a number in the menu, and one mail about it a day without a word of who mailed", async (context) => {
  const go = clock(context);
  const counts = async (who: Somebody) => (await ok<{ mailCheck?: number }>(who("GET", "/api/tickets/counts"))).mailCheck;
  assert.equal(await counts(w.admin), undefined, "nobody uses it yet");
  await w.on();
  assert.deepEqual([await counts(w.admin), await counts(jan), await counts(w.person("lead", ["lead"]))], [0, undefined, undefined]);
  const waits = { headers: null, name: "Evil", subject: "Click here", text: "https://example.net" };
  await w.mail(waits);
  assert.equal(await counts(w.admin), 1);
  const [alert] = alerts();
  assert.equal(alert!.subject, "[Rond] Mail is waiting for an administrator / Er wacht mail op een beheerder");
  assert.doesNotMatch(alert!.text, /Evil|Click|example\.net|jan@/);
  await w.mail(waits);
  await turnOff();
  await w.on();
  go(60);
  await w.mail(waits);
  assert.equal(alerts().length, 1);
  go(24 * 60);
  await w.look();
  assert.equal(alerts().length, 2, "about the two after that");
  go(24 * 60);
  await w.look();
  assert.deepEqual([alerts().length, await counts(w.admin)], [2, 3], "nothing new");
  await w.mail({ from: "spam@example.net", headers: outside });
  go(24 * 60);
  await w.look();
  assert.equal(alerts().length, 2, "and never about strangers");
});

test("mail to administrators that does not go out breaks nothing", async (context) => {
  const go = clock(context);
  await w.on();
  w.graph.mailSays = [500, { error: { code: "ErrorInternalServerError" } }];
  w.box.deliver({ headers: null });
  await ok(w.admin("POST", "/api/settings/mailbox/look"));
  assert.equal((await w.page()).state, "ok");
  w.graph.mailSays = null;
  w.t.p.mail.saveConfig({ alertRecipients: [] });
  go(1);
  assert.deepEqual([(await w.look()).alerts, w.became()], [false, ["waiting unsure"]]);
});

test("Microsoft is gone for sending too: Rond tries that mail again, or says afterwards how long it was", async (context) => {
  const go = clock(context);
  await w.on();
  const fails = async (minutes: number) => {
    w.box.play(LIST, [503], 1);
    go(minutes);
    await w.look();
    return alerts().map((mail) => /cannot|again/.exec(mail.subject)?.[0]);
  };
  w.graph.mailSays = [503];
  await fails(0);
  assert.deepEqual(await fails(61), []);
  w.graph.mailSays = null;
  assert.deepEqual([await fails(15), await fails(15)], [["cannot"], ["cannot"]], "once it went, it is enough");
  await w.look();
  assert.match(alerts()[1]!.text, /That did not work for 2 hours\.[^]*Dat lukte 2 uur niet\./);

  // Both come back at the same time: then nobody heard anything yet.
  w.graph.mails.length = 0;
  w.graph.mailSays = [503];
  await fails(1);
  await fails(180);
  w.graph.mailSays = null;
  await w.look();
  assert.match(alerts()[0]!.text, /Dat lukte 3 uur niet\./);
  assert.equal(alerts().length, 1);
  await fails(1);
  await w.look();
  assert.equal(alerts().length, 1, "a short one is nobody's business");
});

test("somebody sets the clock: the first mail after turning it on comes in, and one that failed does not wait for days", async (context) => {
  const go = clock(context);
  w.box.now = () => Date.now() - 90_000; // the clock of Rond is ahead
  await w.on();
  await w.mail();
  assert.deepEqual(w.became(), ["ticket #1"]);
  w.box.now = () => Date.now();
  w.box.play(MAIL, "ErrorInternalServerError");
  go(26 * 60);
  await w.mail({ subject: "Lamp stuk" });
  go(-26 * 60);
  await w.look();
  assert.deepEqual(w.became(), ["ticket #1", "ticket #2"]);
});

test("the category for mail: it can change, but not go away", async () => {
  await w.on({ categoryId: 3 });
  await refused(w.admin("PUT", "/api/settings/categories/3", { archived: true }), 409, "category_for_mail");
  await refused(w.admin("DELETE", "/api/settings/categories/3"), 409, "category_for_mail");
  await ok(w.admin("PUT", "/api/settings/categories/3", { name: { en: "By mail" } }));
  await refused(w.admin("PATCH", "/api/settings/mailbox", { categoryId: 99 }), 400, "category_unknown");
  const page = await ok<Page>(w.admin("PATCH", "/api/settings/mailbox", { categoryId: 4 }));
  assert.equal(page.categoryId, 4);
  await ok(w.admin("DELETE", "/api/settings/categories/3"));
  await w.mail();
  assert.equal((await w.ticket()).category.id, 4);
  assert.equal((await ok<{ mailbox: string | null }>(jan("GET", "/api/categories"))).mailbox, BOX);
  for (const own of [["no address"], Array(21).fill("a@example.com"), "a@example.com"]) await refused(w.admin("PATCH", "/api/settings/mailbox", { own }), 400, "validation_failed");
});

test("four colleagues in a row, and Exchange is not sure about any of them: that is not about them", async () => {
  await w.on();
  for (const name of ["a", "b", "c"]) await w.mail({ from: `${name}@example.com`, headers: null });
  await w.mail({ from: "c@example.com", headers: null });
  assert.equal((await w.page()).allUnsure, false, "only three");
  await w.mail({ from: "d@example.com", headers: (post) => put(inside(post), "X-MS-Exchange-CrossTenant-FromEntityHeader", "Internet") });
  const at = (await w.page()).lastMail;
  assert.deepEqual([(await w.page()).allUnsure, at], [false, null], "c twice");
  await w.mail({ from: "e@example.com", headers: null });
  await w.mail({ from: "f@example.com", headers: null });
  assert.equal((await w.page()).allUnsure, true);
  const item = await w.mail();
  const { allUnsure, lastMail } = await w.page();
  assert.deepEqual([allUnsure, lastMail], [false, { at: item.fields.receivedDateTime, ticketId: 1 }]);
});

test("after thirty days nobody can read it any more, but the mail does not come back", async (context) => {
  const go = clock(context);
  await w.on();
  await w.mail({ headers: null });
  await w.mail({ from: "spam@example.net", headers: outside });
  await w.mail();
  await turnOff();
  const words = () => w.count("mail_in WHERE subject IS NOT NULL OR text IS NOT NULL OR sender_name IS NOT NULL OR detail IS NOT NULL");
  go(30 * 24 * 60 - 1);
  await w.restart(); // it cleans up at the start, and then once an hour
  assert.deepEqual([words(), (await w.page()).check, (await w.page()).other], [2, 1, 1]);
  go(3);
  w.db.prepare("UPDATE users SET username = 'jan' WHERE id = ?").run(jan.id); // not everybody signs in with an address
  await w.restart();
  assert.deepEqual([words(), (await w.page()).check, (await w.page()).other, w.count("mail_in WHERE sender IS NOT NULL")], [0, 0, 0, 1]);
  w.db.prepare("DELETE FROM users WHERE id = ?").run(jan.id);
  await w.restart();
  assert.equal(w.count("mail_in WHERE sender IS NOT NULL"), 0, "the address of somebody who is gone");
  w.db.exec("UPDATE settings SET value = json_set(value, '$.on', json('true')) WHERE key = 'mailIn'"); // as if it was never off
  await w.look();
  assert.deepEqual([w.count("mail_in"), w.count("tickets")], [3, 1]);
});

test("a mail that Rond sees after more than thirty days stays on the list as long as any other", async (context) => {
  const go = clock(context);
  await w.on();
  const at = Date.now();
  go(32 * 24 * 60); // the server was off
  await w.mail({ headers: null, at });
  await w.restart(); // it cleans up at the start
  assert.equal((await w.page()).check, 1);
});

test("whether you can answer a mail is decided when it goes out, not when it is made", async () => {
  const last = () => w.graph.mails.findLast(({ raw }) => received(raw).to === "fixer@example.com")!.raw;
  /** Who can answer it, and the names of the header lines that say so. */
  const says = () => [/^-- Rond: type your reply above this line\. The reporter will get it\. --/.test(received(last()).text), /^Reply-To: support@example\.com\r$/m.test(last()), (w.db.prepare("SELECT answer FROM mail_sent ORDER BY sent_at DESC LIMIT 1").get() as { answer: string | null }).answer];
  const id = await report(jan);
  await w.sent();
  assert.deepEqual(says(), [false, false, null]);
  /** A mail to the fixer waits, something changes, and then it goes out. */
  const meanwhile = async (change: () => Promise<unknown>) => {
    w.db.prepare("INSERT INTO mail_outbox (kind, user_id, ticket_id, next_at) SELECT 'new', id, ?, '2999-01-01' FROM users WHERE username = 'fixer@example.com'").run(id);
    await change();
    w.t.p.mail.repaired();
    await w.sent();
    return says();
  };
  assert.deepEqual(await meanwhile(() => w.on()), [true, true, "reply"]);
  assert.deepEqual(await meanwhile(turnOff), [false, false, null]);
  w.box.open = [];
  Object.assign(w.box, { known: null });
  assert.deepEqual(await meanwhile(() => w.on()), [false, false, null], "waiting for Microsoft is not reading yet");
  w.box.open = [BOX];
  Object.assign(w.box, { known: null });
  await w.look();
  w.box.play(LIST, [503]);
  await w.look();
  assert.deepEqual(await meanwhile(async () => undefined), [true, true, "reply"], "failing for a while is: nothing gets lost");
});

test("Rond remembers which mail it sent, also while nobody reads the answers: one that comes later finds its report", async () => {
  const smtp = await startSmtpMock();
  w.t.p.mail.saveConfig({ ...smtpMockConfig(smtp), via: "smtp" });
  await report(jan);
  await w.sent();
  await w.t.p.mail.alert("Hello", "A test");
  assert.deepEqual([w.count("mail_sent"), smtp.mails.length], [1, 2], "not the one to administrators");
  w.t.p.mail.saveConfig({ via: "microsoft" });
  await w.on();
  await w.look();
  w.box.answer(smtp.mails[0]!.raw, { words: "Which one?" });
  await w.look();
  await smtp.close();
  // That mail said nothing about who would read the answer.
  assert.deepEqual([w.became(), await w.said()], [["answer #1"], [["note", "fixer", "Which one?"]]]);
});

test("Microsoft took the mail, but Rond did not hear that: an answer finds its report all the same", async ({ mock }) => {
  const { mail } = w.t.p;
  const open = mail.open.bind(mail);
  mock.method(mail, "open", async (...how: Parameters<typeof open>) => {
    const connection = await open(...how);
    const send = connection.send.bind(connection);
    connection.send = async (message) => {
      await send(message);
      throw new Error("the line was cut");
    };
    return connection;
  }, { times: 1 });
  await w.on();
  await report(jan);
  await w.until(() => w.graph.mails.length === 1);
  w.box.answer(w.graph.mails[0]!.raw, { subject: "RE: No sound", text: "Which one?" });
  await ok(w.admin("POST", "/api/settings/mailbox/look")); // not `look`: that waits until every mail went out
  assert.deepEqual(w.became(), ["answer #1"]);
});

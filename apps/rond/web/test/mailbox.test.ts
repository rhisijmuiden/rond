/** What people see of the mailbox: the real page with its real texts, as it is before somebody presses anything. */
import assert from "node:assert/strict";
import { createRequire, registerHooks } from "node:module";
import { mock, test } from "node:test";
import type { ComponentType } from "react";
import type { ByMail, MailInPile, Mailbox, TicketSummary } from "../contract";
import en from "../i18n/en.json";
import nl from "../i18n/nl.json";
import { isColleague, searched } from "../mailbox/place";

// The house style only exists in a bundle, and of a browser there is as much as these pages ask for.
registerHooks({
  resolve: (specifier, context, next) => (specifier.startsWith("@brand/") ? { url: "data:text/javascript,export default {}", shortCircuit: true } : next(specifier, context)),
});
mock.timers.enable({ apis: ["setInterval"] });
Object.assign(globalThis, {
  window: globalThis,
  document: { documentElement: { dataset: {} }, activeElement: { getBoundingClientRect: () => ({}) }, addEventListener() {} },
  matchMedia: () => ({ addEventListener() {} }),
  BroadcastChannel: class extends EventTarget {},
});
// Outside a browser React wants something else in the place of what is live. Here it gets the same.
Object.assign(createRequire(import.meta.url)("react"), { useSyncExternalStore: (_: unknown, now: () => unknown) => now() });
const React = await import("react");
Object.assign(globalThis, { React }); // what tsx makes of JSX in another package
const { renderToStaticMarkup } = await import("react-dom/server");
const { getI18n } = await import("react-i18next");
const { MemoryRouter } = await import("react-router-dom");
const { initI18n } = await import("../../../../packages/ui/src/i18n/index");
const { ApiError, session, setLive } = await import("@rond/ui");
const { AddDialog, ReportDialog } = await import("../mailbox/dialogs");
const { Why } = await import("../mailbox/Why");
const { MailboxPage } = await import("../pages/Mailbox");
const { Coming } = await import("../report/Coming");
const { MailboxNews } = await import("../report/MailboxNews");
const { ReportForm } = await import("../report/ReportForm");
const { MailBadge } = await import("../tickets/badges");
const { Files, MailMark, MailNotes } = await import("../tickets/ByMail");
initI18n({ en, nl }, "Rond");
const { t } = getI18n();
await getI18n().changeLanguage("nl");

const html = <P extends object>(part: ComponentType<P>, props: P) => renderToStaticMarkup(React.createElement(MemoryRouter, null, React.createElement(part, props)));
const wordsIn = (markup: string) => markup.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const linksIn = (markup: string) => [...markup.matchAll(/ href="([^"]+)"/g)].map(([, to]) => to!).filter((to) => !to.startsWith("https://learn.microsoft.com/"));
const numberOf = (markup: string, piece: string) => markup.split(piece).length - 1;

const OFF: Mailbox = {
  ...{ address: "support@example.com", state: "off", off: "never", error: null, nextAt: null, lastOkAt: null, failingSince: null, startAt: null, inbox: null, lastMail: null },
  ...{ othersClosed: null, categoryId: null, own: [], domains: ["example.com"], check: 0, other: 0, allUnsure: false, alerts: true },
};
const LONG_AGO = "2026-01-05T12:00:00Z";
const hoursAgo = (hours: number) => new Date(Date.now() - hours * 60 * 60_000).toISOString();
const ON: Mailbox = { ...OFF, state: "ok", off: null, lastOkAt: LONG_AGO, nextAt: LONG_AGO, startAt: LONG_AGO, othersClosed: true, categoryId: 1 };
const FAILING: Mailbox = { ...ON, state: "failing", failingSince: LONG_AGO };
const MAIL: MailInPile = { id: 1, reason: "unsure", sender: { address: "joost@example.com", name: "Joost", person: null }, subject: "Geen geluid", receivedAt: LONG_AGO, text: "Hoi", ticket: null, detail: null };

function page(mailbox: Mailbox, check: MailInPile[] = [], other: MailInPile[] = []) {
  setLive("/api/settings/mailbox", { ...mailbox, check: mailbox.check || check.length, other: mailbox.other || other.length });
  setLive("/api/settings/mailbox/mails", { check, other });
  return html(MailboxPage, {});
}
/** Whether the card with the commands is there, and whether somebody has to unfold them first. */
const commandsIn = (markup: string) => (!markup.includes(`>${t("mailbox.permission")}<`) ? "none" : markup.includes(t("mailbox.permissionAgain")) ? "folded" : "there");

test("before the first time the page says what it does and gives the commands, and nothing is wrong", () => {
  const first = page(OFF);
  for (const fact of Object.keys(nl.mailbox.facts)) assert.ok(first.includes(t(`mailbox.facts.${fact}`, { domains: "@example.com" })), fact);
  assert.equal(commandsIn(first), "there");
  assert.doesNotMatch(first, /role="alert"/);
  assert.ok(page({ ...OFF, domains: ["example.com", "example.org"] }).includes("@example.com of @example.org"));
});

test("when it cannot be done yet, the page only says what comes first and where", () => {
  for (const [mailbox, error, place] of [
    [{ ...OFF, address: null }, "mailbox_needs_microsoft", "/settings/mail"],
    [{ ...OFF, domains: [] }, "mailbox_needs_domain", "/settings/sign-in"],
    [{ ...OFF, off: "movedAway", address: null }, "mailbox_needs_microsoft", "/settings/mail"],
  ] as [Mailbox, string, string][]) {
    const now = page(mailbox);
    assert.ok(now.includes(t(`errors.${error}`)), error);
    assert.deepEqual(linksIn(now), [place]);
    assert.doesNotMatch(now, /<h2/);
    for (const text of [t("mailbox.offs.movedAway.title"), t("mailbox.missed")]) assert.equal(now.includes(text), mailbox.off === "movedAway", text);
  }
});

test("when it went off, the page says why. The commands are only in the way for who has done them and needs them no more", () => {
  for (const [off, commands] of [["byHand", "folded"], ["restored", "folded"], ["movedBack", "folded"], ["moved", "there"], ["tooWide", "there"]] as const) {
    const now = page({ ...OFF, off });
    assert.ok(now.includes(t(`mailbox.offs.${off}.title`)), off);
    assert.equal(now.includes(t("mailbox.missed")), off !== "restored", `${off}: only after a restore it goes on where it was`);
    assert.equal(now.includes("bg-warn-soft"), off !== "byHand", `${off}: only what nobody did is a warning`);
    assert.equal(commandsIn(now), commands, off);
  }
  assert.ok(page({ ...OFF, off: "tooWide" }).includes(t("errors.mailbox_too_wide")));
  assert.ok(!page({ ...OFF, off: "restored" }).includes(t("mailbox.facts.from")), "after a restore it does not begin with what comes in from now on");
});

test("as long as Microsoft does not let Rond in, that is no alarm: it says how long it takes, when Rond looks again and that asking does not help", () => {
  const waiting: Mailbox = { ...ON, state: "waiting", error: "mailbox_denied", lastOkAt: null, othersClosed: null, startAt: hoursAgo(1.9) };
  const now = page(waiting);
  for (const text of [t("mailbox.waiting"), t("mailbox.waitingText"), t("mailbox.next", { time: "5 jan, 13:00" }).slice(0, -8), t("mailbox.lookLater")]) assert.ok(now.includes(text), text);
  assert.doesNotMatch(now, /role="alert"/);
  assert.equal(commandsIn(now), "folded");
  const secret = page({ ...waiting, error: "mail_app_secret" });
  assert.ok(secret.includes(t("errors.mail_app_secret")) && !secret.includes(t("mailbox.waitingText")), "waiting does not help against another mistake");
  // Microsoft never needs more than two hours: then it does not come by itself.
  const long = page({ ...waiting, startAt: hoursAgo(2.1) });
  assert.ok(long.includes(t("mailbox.waitingLong")) && !long.includes(t("mailbox.waitingText")));
  assert.deepEqual([now.includes("bg-warn-soft"), long.includes("bg-warn-soft"), commandsIn(long)], [false, true, "there"]);
});

test("when it fails, there is one alarm with what is wrong, where somebody solves it, and that nothing gets lost", () => {
  for (const [error, places] of Object.entries({ mailbox_denied: [], mailbox_missing: ["/settings/mail"], mailbox_needs_domain: ["/settings/sign-in"], mail_app_secret: ["/settings/sign-in"], mailbox_unreachable: [] })) {
    const now = page({ ...FAILING, error });
    assert.equal(numberOf(now, 'role="alert"'), 1, error);
    for (const text of [t(`errors.${error}`), t("mailbox.safe"), t("mailbox.failingSince", { time: "5 jan" })]) assert.ok(now.includes(text), `${error}: ${text}`);
    assert.deepEqual(linksIn(now), places);
    assert.equal(commandsIn(now), error === "mailbox_denied" ? "there" : "none", error);
  }
  for (const state of ["ok", "waiting", "failing"] as const) {
    const sendingOff = page({ ...ON, state, address: null });
    for (const text of [t("mailbox.introOff"), t("mailbox.failing"), t("errors.mailbox_needs_microsoft")]) assert.ok(sendingOff.includes(text), `sending is off, and Rond did not notice yet: ${state}: ${text}`);
  }
  assert.ok(!page({ ...ON, address: null, alerts: false }).includes(t("mailbox.noAlerts")), "who gets a warning can be filled in: it is the sending that is off");
  const denied = page({ ...FAILING, error: "mailbox_denied" }, [MAIL]);
  assert.ok(denied.indexOf(t("mailbox.permission")) < denied.indexOf(t("mailbox.pile.title")), "the commands that it is about come before the mails that wait");
});

test("when it works, one time that went wrong is no alarm. The page does say when nobody would hear of an alarm, and when Rond could not see whether other mailboxes are closed", () => {
  const fine = page(ON);
  assert.doesNotMatch(fine, /role="alert"|bg-warn-soft/);
  assert.deepEqual(linksIn(fine), []);
  assert.equal(commandsIn(fine), "none");
  const first = t("mailbox.tryIt", { address: ON.address });
  assert.ok(fine.includes(first) && !page({ ...ON, lastMail: { at: LONG_AGO, ticketId: 4 } }).includes(first), "until the first mail it says how somebody can try it");
  const hiccup = page({ ...ON, error: "mailbox_unreachable" });
  assert.ok(hiccup.includes(t("mailbox.hiccup")));
  assert.doesNotMatch(hiccup, /role="alert"/);
  assert.deepEqual(linksIn(page({ ...ON, alerts: false })), ["/settings/mail"]);
  assert.ok(page({ ...ON, othersClosed: null }).includes(t("mailbox.othersUnknown")));
});

test("a mail that waits has the reason, the name and the address. Nothing that is in it is a link", () => {
  const trap = 'Klik op https://example.net/in of <a href="https://example.net">hier</a>';
  const now = page(ON, [{ ...MAIL, subject: trap, text: trap, detail: trap, sender: { ...MAIL.sender, name: trap }, ticket: { id: 7, title: "De lamp" } }]);
  assert.deepEqual(linksIn(now), ["/tickets/7"]);
  assert.equal(numberOf(now, ">Klik op https://example.net/in of &lt;a href="), 4, "it is there as it was written");
  for (const text of [t("mailbox.reasons.unsure.name"), t("mailbox.reasons.unsure.text"), "joost@example.com"]) assert.ok(now.includes(text), text);
  assert.match(now, /bg-warn-soft/, "only this one can be somebody else");
  assert.doesNotMatch(page(ON, [{ ...MAIL, reason: "notForUs" }]), /bg-warn-soft/);
  const empty = wordsIn(page(ON, [{ ...MAIL, reason: "empty", subject: "", text: null, sender: { address: null, name: null, person: null } }]));
  assert.ok(empty.includes(`${t("mailbox.pile.noSubject")} ${t("mailbox.pile.nobody")}`), empty);
  const some = page({ ...ON, check: 143, allUnsure: true }, [MAIL]);
  for (const text of [t("mailbox.pile.rest", { shown: 1, count: 143 }), t("mailbox.pile.allUnsure")]) assert.ok(some.includes(text) && !now.includes(text), text);
});

test("what Rond does nothing with is folded, with its number, and asks for nothing", () => {
  const other: MailInPile[] = [{ ...MAIL, reason: "outside", text: null }, { ...MAIL, id: 2, reason: "automatic", text: null }];
  const now = page(ON, [], other);
  assert.match(now, new RegExp(`<details(?! open).*${t("mailbox.pile.other", { count: 2 })}.*</details>`));
  assert.ok(!now.includes(t("mailbox.pile.title")));
  assert.equal(numberOf(now, t("mailbox.report")), 2);
  for (const without of [`>${t("mailbox.done")}<`, 'type="checkbox"', "mailbox.reasons."]) assert.ok(!now.includes(without), without);
  assert.ok(page({ ...ON, other: 143 }, [], other).includes(t("mailbox.pile.rest", { shown: 2, count: 143 })));
});

test("one mail can be done at once, of several somebody can choose", () => {
  assert.equal(numberOf(page(ON, [MAIL]), 'type="checkbox"'), 0);
  assert.equal(numberOf(page(ON, [MAIL, { ...MAIL, id: 2 }]), 'type="checkbox"'), 3);
});

test("somebody who is new is only offered for an address of ours, and not when Rond tried that already or nobody wrote it", () => {
  for (const Dialog of [ReportDialog, AddDialog]) {
    const picked = (mail: MailInPile) => html(Dialog, { mail, mailbox: ON, url: "", onClose() {}, onPlaced: async () => {} }).match(/<option value="([^"]*)"[^>]*selected/)?.[1];
    assert.equal(picked(MAIL), "new");
    for (const reason of ["unknown", "bounce"] as const) assert.equal(picked({ ...MAIL, reason }), "", reason);
    assert.equal(picked({ ...MAIL, sender: { ...MAIL.sender, address: "joost@example.net" } }), "");
    assert.equal(picked({ ...MAIL, sender: { ...MAIL.sender, person: { id: 5, name: "Joost" } } }), "5");
  }
});

test("before a mail without new words goes to a ticket, the dialog says that it becomes a note, whoever wrote it", () => {
  const says = (reason: MailInPile["reason"]) => html(AddDialog, { mail: { ...MAIL, reason }, mailbox: ON, url: "", onClose() {}, onPlaced: async () => {} });
  for (const reason of ["empty", "whichReport"] as const) assert.deepEqual([t("mailbox.addEmpty"), t("mailbox.addHint")].map((hint) => says(reason).includes(hint)), [reason === "empty", reason !== "empty"], reason);
});

test("who has an address of ours is a colleague, and nobody else", () => {
  assert.equal(isColleague("Joost@Example.com", ["example.org", "example.com"]), true);
  for (const address of ["joost@example.net", "joost@sub.example.com", "joost@example.com@example.net", "joost@example.net@example.com", null]) assert.equal(isColleague(address, ["example.com"]), false, String(address));
});

const ticket = (id: number, title: string, reporter = 1) => ({ id, title, reporter: { id: reporter, name: "" } }) as TicketSummary;
const NOTHING = { query: "", suggested: null, open: [] as TicketSummary[], done: [] as TicketSummary[], sender: null, chosen: null };
const idsOf = (tickets: { id: number }[]) => tickets.map(({ id }) => id);

test("the ticket to pick is near the top: where the mail seems to belong, then those of the sender, then the rest", () => {
  const open = [ticket(9, "Lamp"), ticket(8, "Deur"), ticket(7, "Muis"), ticket(6, "Kabel", 2), ticket(5, "Stoel"), ticket(4, "Scherm", 2)];
  assert.deepEqual(idsOf(searched({ ...NOTHING, open, sender: 2 })), [6, 4, 9, 8]);
  assert.deepEqual(idsOf(searched({ ...NOTHING, open, sender: 2, suggested: ticket(7, "Muis") })), [7, 6, 4, 9]);
  assert.deepEqual(idsOf(searched({ ...NOTHING, open: open.slice(3), sender: 2, suggested: ticket(5, "Stoel") })), [5, 6, 4], "and each of them once");
  assert.deepEqual(idsOf(searched({ ...NOTHING, open, chosen: 5 })), [5, 9, 8, 7, 6], "what was picked stays in sight");
});

test("a search is by number or by words, and has what is done as well", () => {
  const open = [ticket(12, "Lamp in studio 2"), ticket(2, "Deur"), ticket(3, "Lamp in de gang")];
  const found = (query: string, done: TicketSummary[] = []) => idsOf(searched({ ...NOTHING, open, query, done }));
  assert.deepEqual(found("#12"), [12]);
  assert.deepEqual(found("2"), [12, 2]);
  assert.deepEqual(found("  LAMP gang "), [3]);
  assert.deepEqual(found("kabel", [ticket(1, "Geen beeld")]), [1], "the server looks further than the title");
});

const BY_MAIL: ByMail = { at: "2026-01-05T12:00:00Z" };

test("next to a message is that it came by mail, and when it was sent once that is more than ten minutes earlier", () => {
  const mark = (at: string) => wordsIn(html(MailMark, { mail: BY_MAIL, at }));
  assert.equal(mark("2026-01-05T12:10:00Z"), t("ticket.byMail"));
  assert.match(mark("2026-01-05T12:10:01Z"), /^Per mail van 5 jan/);
});

test("a file is only for downloading, with its name and size", () => {
  const files = html(Files, { files: [{ id: "3", name: 'a"b.pdf', size: 2048 }] });
  assert.match(files, /<a href="\/api\/attachments\/3" download="a&quot;b.pdf"/);
  assert.match(wordsIn(files), /a&quot;b\.pdf 2(\.0)? KB$/);
});

test("a message says what did not come along and why, and staff sees who took it in", () => {
  const notes = (mail: Partial<ByMail>) => html(MailNotes, { mail: { ...BY_MAIL, ...mail } });
  assert.equal(notes({}), "");
  assert.equal(notes({ leftOut: [], small: 0 }), "");
  const all = notes({
    takenInBy: { id: 1, name: "Alex" },
    leftOut: [{ name: "a.avi", why: "kind" }, { name: "b.avi", why: "kind" }, { name: "c.wav", why: "size" }, { name: "d.pdf", why: "count" }, { name: "Plan", why: "link" }, { name: "e.pdf", why: "failed" }, { name: "", why: "failed" }],
    small: 2,
    cut: true,
  });
  assert.deepEqual([...all.matchAll(/<li>(.*?)<\/li>/g)].map(([, note]) => note), [
    t("ticket.takenInBy", { name: "Alex" }),
    t("ticket.leftOut.kind", { names: "a.avi en b.avi" }),
    t("ticket.leftOut.size", { names: "c.wav" }),
    t("ticket.leftOut.count", { names: "d.pdf" }),
    t("ticket.leftOut.link", { names: "Plan" }),
    t("ticket.leftOut.failed", { names: "e.pdf" }),
    t("ticket.leftOut.unknown"),
    t("ticket.leftOut.small", { count: 2 }),
    t("ticket.cut"),
  ]);
  assert.ok(notes({ takenInBy: null }).includes(t("ticket.takenInBy", { name: t("who.somebody") })), "that account is gone");
});

test("the start page of an administrator is quiet, until mail does not come in or somebody has to look", () => {
  const news = (mailbox: Mailbox) => {
    setLive("/api/settings/mailbox", mailbox);
    return wordsIn(html(MailboxNews, {}));
  };
  for (const quiet of [OFF, ON, { ...OFF, off: "byHand" }, { ...ON, state: "waiting", startAt: hoursAgo(1.9) }, { ...ON, error: "mailbox_unreachable" }, { ...ON, other: 9 }] as Mailbox[]) assert.equal(news(quiet), "");
  for (const off of ["restored", "moved", "movedAway", "movedBack", "tooWide"] as const) assert.ok(news({ ...OFF, off }).startsWith(t(`mailbox.offs.${off}.title`)), off);
  assert.ok(news({ ...ON, state: "waiting", startAt: hoursAgo(2.1) }).startsWith(t("mailbox.news.waiting")), "nobody else tells that it takes too long");
  assert.match(news({ ...FAILING, check: 1 }), /^Rond kan de mailbox niet lezen, sinds 5 jan.* Er wacht 1 mail op een beheerder\. Bekijk de pagina Mailbox$/);
  assert.match(news({ ...ON, check: 3 }), /^Er wachten 3 mails op een beheerder\./);
});

test("what is new does not say that people can mail: that is so once somebody turned it on", () => {
  assert.match(wordsIn(html(Coming, {})), /Mailbox Melden per mail, als een beheerder dat aanzet\./);
});

test("the report page has the address to mail to, but only while Rond reads it", () => {
  Object.assign(session.get(), { user: { id: 1 } });
  const form = (mailbox: string | null) => {
    setLive("/api/categories", { categories: [], mailbox });
    setLive("/api/tickets/mine", { tickets: [] });
    return linksIn(html(ReportForm, {}));
  };
  assert.deepEqual(form("support@example.com"), ["mailto:support@example.com", "/say"]);
  assert.deepEqual(form(null), ["/say"]);
});

test("the number in the menu is what waits for an administrator", () => {
  setLive("/api/tickets/counts", { mineUnread: 0, open: 4, mailCheck: 2 });
  assert.match(html(MailBadge, {}), /Er wachten 2 mails op een beheerder/);
  setLive("/api/tickets/counts", { mineUnread: 0, open: 4 });
  assert.equal(html(MailBadge, {}), "");
});

test("a right that is too wide has two causes, and each is solved somewhere else", () => {
  for (const cause of ["entra", "exchange"]) assert.equal(wordsIn(html(Why, { error: new ApiError(409, "mailbox_too_wide", cause) })), t(`errors.mailbox_too_wide_${cause}`));
  assert.equal(wordsIn(html(Why, { error: "mailbox_too_wide" })), t("errors.mailbox_too_wide"));
});

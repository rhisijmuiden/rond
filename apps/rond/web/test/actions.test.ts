import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { mock, test } from "node:test";
import type { Ticket } from "../contract";

// Only what this needs of @rond/ui: the rest of it only works in a bundle.
const UI = new URL("../../../../packages/ui/src/", import.meta.url);
const NEEDED = `export * from "${UI}api.ts"; export * from "${UI}live.ts"; export * from "${UI}sending.ts"; export const session = { get: () => ({ user: globalThis.user }) }, useErrorText = () => String;`;
registerHooks({
  resolve: (specifier, context, next) => (specifier === "@rond/ui" ? { url: `data:text/javascript,${encodeURIComponent(NEEDED)}`, shortCircuit: true } : next(specifier, context)),
});

const at = (minute: number, status: string) => ({ id: 7, title: "No sound", status, updatedAt: `2026-01-01T10:0${minute}:00.000Z` }) as Ticket;
/** How the ticket is on the server, and how often it was asked for. */
let there = at(1, "new");
let asked = 0;
/** The page that somebody is on, and who that is. */
const location = { pathname: "/tickets/7" };
Object.assign(globalThis, {
  window: Object.assign(new EventTarget(), { location }),
  user: { id: 1 },
  document: new EventTarget(),
  fetch: async () => (asked++, new Response(JSON.stringify(there))),
});
mock.timers.enable({ apis: ["setInterval"] }); // so nothing is asked again by itself
const { changeTicket, showTicket, ticketUrl } = await import("../tickets/actions");
const { stateOf, watch } = await import("../../../../packages/ui/src/live");
const { outcomes } = await import("../../../../packages/ui/src/sending");
const { ApiError } = await import("../../../../packages/ui/src/api");
const shown = () => (stateOf(ticketUrl(7)).data as Ticket).status;

test("an answer that took long does not bring back how a ticket was", async () => {
  watch(ticketUrl(7), () => undefined);
  await showTicket(at(3, "busy"));
  assert.deepEqual([shown(), asked], ["busy", 1], "the answer has the ticket in it, so it does not ask again");
  there = at(4, "done");
  await showTicket(at(2, "waiting"));
  assert.deepEqual([shown(), asked], ["done", 2]);
  await showTicket(at(4, "new"));
  assert.equal(shown(), "new", "at the same moment: the last answer");
});

test("a call that failed can have arrived all the same, so the page asks how it is now", async () => {
  there = at(5, "busy");
  asked = 0;
  await assert.rejects(changeTicket(there, Promise.reject(new TypeError("no connection"))), /no connection/);
  await new Promise((done) => setImmediate(done));
  assert.deepEqual([shown(), asked, outcomes.get()], ["busy", 1, []], "and the page itself says that it failed");
});

test("whoever walked on meanwhile hears on the next page that it failed, until they try again", async () => {
  /** Presses a button on the page of the ticket. It fails once `meanwhile` has happened. */
  const press = (meanwhile: () => void, error: Error = new TypeError("no connection")) => {
    location.pathname = "/tickets/7";
    const call = changeTicket(there, new Promise((_, fail) => setImmediate(() => (meanwhile(), fail(error)))));
    assert.deepEqual(outcomes.get(), [], "what was said about the time before is over");
    return assert.rejects(call, error);
  };
  const said = () => outcomes.get().map(({ title, text, to, error }) => [title, text, to, String(error)]);
  const walkOn = () => void (location.pathname = "/tickets");
  await press(walkOn);
  assert.deepEqual(said(), [["No sound", "ticket.notDone", "/tickets/7", "TypeError: no connection"]]);
  await press(() => (walkOn(), Object.assign(globalThis, { user: { id: 2 } })));
  assert.deepEqual(said(), [], "not for somebody else");

  const changed = (minute: number) => () => (walkOn(), void (there = at(minute, "busy")));
  await press(changed(6));
  assert.deepEqual(said(), [], "it did arrive: only the answer got lost");
  await press(changed(7), new ApiError(409, "already_taken", "already_taken"));
  assert.equal(said().length, 1, "somebody else was first");
});

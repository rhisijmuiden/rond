import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { isInstalling, untilInstalled } from "../src/installing.ts";

Object.assign(globalThis, { window: new EventTarget() });
type State = { status: "installing" | "installed" | "failed"; at: string } | null;
const state = (status: "installing" | "installed" | "failed"): State => ({ status, at: "2026-01-01T00:00:00.000Z" });
/** What the server has to say, one round after the other. null: it is restarting. */
let rounds: ({ applying: boolean; state: State; version: string } | null)[] = [];
let asked: string[] = [];
globalThis.fetch = (async (url: string) => {
  asked.push(url);
  const now = rounds[0]!;
  const isVersion = url === "/api/system/health";
  if (isVersion) rounds.shift(); // the last question of a round
  if (!now) throw new TypeError("connection lost");
  return Response.json(isVersion ? { version: now.version } : { applying: now.applying, state: now.state });
}) as typeof fetch;
const follow = (...list: typeof rounds) => ((rounds = list), untilInstalled("0.1.0", 0));
beforeEach(() => void (asked = []));

test("an installation is going on from the moment that somebody presses the button", () => {
  assert.equal(isInstalling({ applying: true, state: null }), true);
  assert.equal(isInstalling({ applying: true, state: state("failed") }), true, "that is the one of the time before");
  assert.equal(isInstalling({ applying: false, state: state("installing") }), true);
  for (const s of [null, state("installed"), state("failed")]) assert.equal(isInstalling({ applying: false, state: s }), false);
});

test("followed until the server answers with another version", async () => {
  const fetching = { applying: true, state: state("failed"), version: "0.1.0" };
  const installing = { applying: true, state: state("installing"), version: "0.1.0" };
  const done = { applying: false, state: state("installed"), version: "0.2.0" };
  assert.equal(await follow(fetching, fetching, installing, null, null, done), "restarted");
  assert.equal(asked.length, 12);
  assert.equal(await follow(installing, done), "restarted", "the state of the new server never comes next to the version of the old one");
});

test("nothing is going on any more and it is the same version: that is how it ended", async () => {
  const fetching = { applying: true, state: null, version: "0.1.0" };
  assert.deepEqual(await follow(fetching, { applying: false, state: state("failed"), version: "0.1.0" }), { applying: false, state: state("failed") });
  assert.deepEqual(await follow(fetching, { applying: false, state: null, version: "0.1.0" }), { applying: false, state: null }, "such as: there was no update any more");
});

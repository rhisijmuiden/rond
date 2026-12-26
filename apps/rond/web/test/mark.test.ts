import assert from "node:assert/strict";
import { test } from "node:test";
import type { Message } from "../contract";
import { lastOf, moveMark, newIn, type Mark } from "../tickets/mark";

const [ME, OTHER] = [1, 2];
const by = (author: number | null) => (id: number, kind: Message["kind"] = "reply") => ({ id, kind, author: author && { id: author, name: "" } }) as Message;
const [mine, theirs, nobodys] = [by(ME), by(OTHER), by(null)];

/** A conversation that is open on a screen. Messages come in at a time, and the line follows. */
function open(...start: Message[]) {
  let messages = start;
  let mark: Mark = { after: lastOf(start), since: 0, places: new Map() };
  return {
    comes(at: number, usedAt: number, ...more: Message[]) {
      const last = lastOf(messages);
      messages = [...messages, ...more];
      mark = moveMark(mark, messages, last, ME, usedAt, at);
      return newIn(messages, mark.after, ME).map((message) => message.id);
    },
    see: (...ids: number[]) => void (mark = { ...mark, places: new Map([...mark.places, ...ids.map((id) => [id, "seen"] as const)]) }),
    miss: (id: number) => void (mark = { ...mark, places: new Map([...mark.places, [id, "below"]]) }),
  };
}

test("what others write is new, what happened and what you write yourself is not", () => {
  const thread = open(mine(1), theirs(2));
  assert.deepEqual(thread.comes(10, 5, theirs(3, "event")), []);
  assert.deepEqual(thread.comes(20, 5, mine(4)), []);
  assert.deepEqual(thread.comes(30, 5, theirs(5, "event"), theirs(6, "note"), nobodys(7)), [6, 7]);
});

test("nobody was there: the line stays above the first one, however much comes after it", () => {
  const thread = open(theirs(1));
  assert.deepEqual(thread.comes(10, 5, theirs(2)), [2]);
  assert.deepEqual(thread.comes(20, 5, theirs(3)), [2, 3]);
  thread.see(2, 3);
  assert.deepEqual(thread.comes(30, 5, theirs(4)), [2, 3, 4], "it was in view, but nobody touched the window since");
});

test("somebody was there, but did not scroll down to it: then it stays new", () => {
  const thread = open(theirs(1));
  thread.comes(10, 5, theirs(2));
  thread.miss(2);
  assert.deepEqual(thread.comes(30, 25, theirs(3)), [2, 3]);
});

test("somebody has seen it: the line goes to what comes after that", () => {
  const thread = open(theirs(1));
  thread.comes(10, 5, theirs(2));
  thread.see(2);
  assert.deepEqual(thread.comes(30, 25, theirs(3, "event")), [2], "but only to something to read");
  assert.deepEqual(thread.comes(40, 25, theirs(4)), [4]);
});

test("the line never goes past a message that was not in view", () => {
  const thread = open(theirs(1));
  thread.comes(10, 5, theirs(2));
  thread.see(2);
  thread.comes(20, 5, theirs(3));
  thread.miss(3);
  assert.deepEqual(thread.comes(40, 25, theirs(4)), [3, 4]);
});

test("your own answer takes away what you have seen, and nothing else", () => {
  const thread = open(theirs(1));
  thread.comes(10, 5, theirs(2));
  thread.see(2);
  assert.deepEqual(thread.comes(20, 5, mine(3)), [], "also when it comes from another device");
  assert.deepEqual(thread.comes(30, 25, theirs(4), mine(5)), [4], "it came in just before the answer");
  thread.miss(4);
  assert.deepEqual(thread.comes(40, 35, mine(6)), [4], "and nobody has looked at it yet");
  thread.see(4);
  assert.deepEqual(thread.comes(50, 45, mine(7), theirs(8)), [8]);
});

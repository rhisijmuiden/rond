import assert from "node:assert/strict";
import { test } from "node:test";
import { showsPerson } from "../src/api.ts";
import { inOrder } from "../src/inOrder.ts";

/** A server that answers when the test says so. */
function server() {
  const asked: string[] = [];
  const answer: Record<string, { give: (value: string) => void; fail: (reason: Error) => void }> = {};
  const call = (name: string) => () => {
    asked.push(name);
    return new Promise<string>((give, fail) => (answer[name] = { give, fail }));
  };
  return { asked, answer, call };
}
const settle = () => new Promise((done) => setImmediate(done));

test("the next call waits for the one before, and only the last answer counts", async () => {
  const { asked, answer, call } = server();
  const save = inOrder();
  const first = save(call("a"));
  const second = save(call("b"));
  await settle();
  assert.deepEqual(asked, ["a"]);
  answer.a!.give("after a");
  assert.equal(await first, null);
  await settle();
  assert.deepEqual(asked, ["a", "b"]);
  answer.b!.give("after b");
  assert.equal(await second, "after b");
});

test("a call that fails says so, and does not hold up the next one", async () => {
  const { answer, call } = server();
  const save = inOrder();
  const first = save(call("a"));
  const second = save(call("b"));
  await settle();
  answer.a!.fail(new Error("no"));
  await assert.rejects(first, /no/);
  await settle();
  answer.b!.give("after b");
  assert.equal(await second, "after b");
});

test("calls with time between them each give their answer", async () => {
  const save = inOrder();
  assert.equal(await save(async () => 1), 1);
  assert.equal(await save(async () => 2), 2);
});

test("what still waits when somebody else sits down behind the screen does not go in their name", async () => {
  const { asked, answer, call } = server();
  const save = inOrder();
  showsPerson(7);
  const first = save(call("a"));
  const second = save(call("b"));
  await settle();
  showsPerson(); // the session ended
  showsPerson(8);
  answer.a!.fail(new Error("no connection"));
  await assert.rejects(first, /no connection/);
  await settle();
  assert.deepEqual(asked, ["a"]);
  assert.equal(await second, null);
  showsPerson();
});

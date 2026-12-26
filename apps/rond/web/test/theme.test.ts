import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

test("a page that did not get its start file or its stylesheet does something about that a moment later. Not for a picture", () => {
  let lost = (_: { target: object }) => {};
  const later: (() => void)[] = [];
  const done: string[] = [];
  runInNewContext(readFileSync(new URL("../public/theme.js", import.meta.url), "utf8"), {
    localStorage: { getItem: () => "dark" },
    document: { documentElement: { dataset: {} } },
    addEventListener: (_: string, listener: typeof lost) => void (lost = listener),
    setTimeout: (go: () => void) => later.push(go),
    location: { reload: () => done.push("loaded again") },
  });
  lost({ target: { src: "/api/attachments/1" } });
  assert.equal(later.length, 0);
  lost({ target: { type: "module" } });
  lost({ target: { type: "", rel: "stylesheet", cloneNode: () => "copy", replaceWith: (other: string) => done.push(other) } });
  assert.deepEqual(done, []);
  for (const go of later) go();
  assert.deepEqual(done, ["loaded again", "copy"]);
});

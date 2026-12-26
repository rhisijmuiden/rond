import assert from "node:assert/strict";
import { test } from "node:test";
import { takesRoom } from "../src/takesRoom.ts";

test("the page knows how much of the window something takes, also when it gets higher, until it is gone", () => {
  const page = new Map<string, string>();
  let changed = () => {};
  Object.assign(globalThis, {
    document: { documentElement: { style: { setProperty: (name: string, value: string) => page.set(name, value), removeProperty: (name: string) => page.delete(name) } } },
    ResizeObserver: class {
      constructor(tell: () => void) {
        changed = tell;
      }
      observe() {
        changed();
      }
      disconnect() {
        changed = () => {};
      }
    },
  });
  const bar = { offsetHeight: 70 };
  const gone = takesRoom("--save-bar", 24)(bar as HTMLDivElement);
  assert.deepEqual([...page], [["--save-bar", "94px"]]);
  bar.offsetHeight = 98; // "Not saved yet" came above the buttons
  changed();
  assert.deepEqual([...page], [["--save-bar", "122px"]]);
  gone();
  changed();
  assert.deepEqual([...page], []);
});

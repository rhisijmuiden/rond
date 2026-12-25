import assert from "node:assert/strict";
import { test } from "node:test";
import { upload } from "../src/api.ts";

test("a file that was taken back before it started is not sent", async () => {
  let sent = 0;
  class FakeRequest {
    upload = {};
    open() {}
    setRequestHeader() {}
    send() {
      sent++;
    }
  }
  globalThis.XMLHttpRequest = FakeRequest as never;
  await assert.rejects(upload("/api/attachments", new Blob(["a"]), () => undefined, AbortSignal.abort()), { name: "AbortError" });
  assert.equal(sent, 0);
});

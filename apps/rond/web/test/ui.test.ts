import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

// The file with the button loads the session as well, and that only works in a bundle. Of a text, the key will do.
const stubs: Record<string, string> = {
  "../session": "export const useSession = null",
  "react-i18next": "export const useTranslation = () => ({ t: (key) => key })",
};
registerHooks({
  resolve: (specifier, context, next) => (specifier in stubs ? { url: `data:text/javascript,${stubs[specifier]}`, shortCircuit: true } : next(specifier, context)),
});
Object.assign(globalThis, { React }); // what tsx makes of JSX in another package
const { Alert, Button, copyText } = await import("../../../../packages/ui/src/components/ui");

test("the text of a button is in an element of its own, so a translated page survives the spinner in front of it", () => {
  const html = (loading: boolean) => renderToStaticMarkup(React.createElement(Button, { loading }, "Send"));
  assert.match(html(false), /^<button[^>]*><span>Send<\/span><\/button>$/);
  assert.match(html(true), /<\/svg><span>Send<\/span><\/button>$/);
});

test("a message that stays has a cross, and no other message has one", () => {
  const html = (onClose?: () => void) => renderToStaticMarkup(React.createElement(Alert, { tone: "ok", onClose, children: "Sent" }));
  assert.doesNotMatch(html(), /<button/);
  assert.match(html(() => {}), /Sent.*<button[^>]* aria-label="common.close"/);
});

test("without https there is no clipboard, and a copy is still what was asked for instead of what stands on the page", async () => {
  const copied: string[] = [];
  const page = Object.assign(new EventTarget(), {
    execCommand: () => !page.dispatchEvent(Object.assign(new Event("copy", { cancelable: true }), { clipboardData: { setData: (_: string, text: string) => copied.push(text) } })),
  });
  Object.assign(globalThis, { document: page, getSelection: () => ({ selectAllChildren() {} }) });
  assert.equal(await copyText("https://example.com/", {} as Element), true);
  assert.equal(page.execCommand(), false, "what somebody copies after that is their own");
  assert.deepEqual(copied, ["https://example.com/"]);
  page.execCommand = () => false;
  assert.equal(await copyText("https://example.com/", {} as Element), false, "a browser that does not want it");
});

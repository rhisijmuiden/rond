import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import nl from "../i18n/nl.json";

// The badges with their real texts, without the rest of the page around them.
const stubs: Record<string, string> = {
  "@rond/ui": "export const useLive = () => ({ data: globalThis.counts }), NavCount = ({ label }) => label",
  "react-i18next": "export const useTranslation = () => ({ t: globalThis.t })",
};
registerHooks({
  resolve: (specifier, context, next) => (specifier in stubs ? { url: `data:text/javascript,${stubs[specifier]}`, shortCircuit: true } : next(specifier, context)),
});
const t = (key: string, { count }: { count: number }) => {
  const texts: Record<string, string> = nl.app, name = key.slice("app.".length);
  return (texts[name] ?? texts[`${name}_${count === 1 ? "one" : "other"}`]!).replace("{{count}}", String(count));
};
Object.assign(globalThis, { React, t });
const { AnswersBadge, OpenBadge } = await import("../tickets/badges");

test("a number in the menu is read aloud with the word that is on the page: reports for who reported, tickets for who solves them", () => {
  Object.assign(globalThis, { counts: { open: 7, assignedUnread: 2, mineUnread: 1 } });
  assert.equal(renderToStaticMarkup(React.createElement(OpenBadge)), "7 open, 2 tickets met nieuws");
  assert.equal(renderToStaticMarkup(React.createElement(AnswersBadge)), "1 melding met nieuws");
  Object.assign(globalThis, { counts: { open: 7, assignedUnread: 0, mineUnread: 0 } });
  assert.equal(renderToStaticMarkup(React.createElement(OpenBadge)), "7 open");
});

import type { Doc } from "../../../shared/handbook/format";

/** What somebody begins with: "Explanation", "How-to" and "Blank" in the dialog "New article". For now all of them empty. */
export function template(_which: "explanation" | "howto" | "empty", _t: (key: string) => string): Doc {
  return { type: "doc", v: 1, content: [{ type: "paragraph" }] };
}

import type { Slice } from "@tiptap/pm/model";
import type { EditorState } from "@tiptap/pm/state";
import { safeHref } from "../../../shared/handbook/format";

export const WITH_SCHEME = /^(?:https?:\/\/|mailto:|tel:)/i;
/** The address that somebody typed or pasted, or null when it is no address. What is on the network of the studio itself mostly has no certificate: that gets http. */
export function addressIn(words: string): string | null {
  if (/\s/.test(words)) return null;
  if (WITH_SCHEME.test(words)) return safeHref(words);
  if (/^[^@/:]+@[\w-]+(?:\.[\w-]+)+$/.test(words)) return safeHref(`mailto:${words}`);
  if (/^(?:\d{1,3}\.){3}\d{1,3}(?:[:/]|$)|^[\w-]+:\d+(?:\/|$)|^[\w.-]+\.(?:local|lan)(?:[:/]|$)/i.test(words)) return safeHref(`http://${words}`);
  return /^[\w-]+(?:\.[\w-]+)*\.\p{L}{2,}(?:[:/?#]|$)/u.test(words) ? safeHref(`https://${words}`) : null;
}
/** An address as people read it. */
export const short = (href: string) => href.replace(/^(?:https?:\/\/|mailto:|tel:)/, "").replace(/\/$/, "");

/**
 * The address that somebody pastes over words that are selected: those become a link to it. An address that is selected makes
 * way for the new one. The link itself comes first: Edge has the title of the page with an address, and what a link shows is
 * often only half of it.
 */
export function addressOver({ doc, selection: { empty, $from, $to } }: EditorState, pasted: string, { content }: Slice): string | null {
  if (empty || !$from.sameParent($to) || !/^https?:\/\/\S+$/i.test(pasted) || addressIn(doc.textBetween($from.pos, $to.pos).trim())) return null;
  let href: string | null = null;
  content.descendants((node) => void (href ??= node.marks.find(({ type }) => type.name === "link")?.attrs.href ?? null));
  return href ?? safeHref(pasted);
}

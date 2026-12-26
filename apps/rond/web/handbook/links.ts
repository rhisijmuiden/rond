import type { Link } from "../../shared/handbook/contract";
import { find, fold } from "../../shared/handbook/search";

/** On the network of the studio, by the looks of it: such an address does not work at home. */
export function isOurs(address: string) {
  const host = address.trim().toLowerCase().replace(/^[a-z][a-z\d+.-]*:\/+/, "").split(/[/?#:]/)[0]!;
  return /^(10|192\.168|172\.(1[6-9]|2\d|3[01]))\.[\d.]+$/.test(host) || /\.(local|lan)$/.test(host) || /^[^.\s]+$/.test(host);
}

/** What somebody typed, with https:// in front when that was left out. In a studio many things have none: there a browser takes http:// as well. */
export function addressOf(typed: string) {
  const address = typed.trim();
  return /^[a-z][a-z\d+.-]*:\//i.test(address) ? address : `${isOurs(address) ? "http" : "https"}://${address}`;
}

/** An address as people know it: "stream.example.com". */
export const shortUrl = (url: string) => url.replace(/^https?:\/\//, "").replace(/\/$/, "");

/** The same links as the server finds. Without something to look for all of them, by name. */
export function findLinks(links: readonly Link[], q: string): { found: Link[]; loose: boolean } {
  const byName = [...links].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  if (!q) return { found: byName, loose: false };
  const { found, loose } = find(byName.map((link) => ({ link, folded: [fold(link.name), fold(link.alsoCalled), fold(`${link.purpose}\n${link.url}`)] as const })), q, Infinity);
  return { found: found.map(({ link }) => link), loose };
}

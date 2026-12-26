const SAFE = /https:\/\/[a-z0-9-]+\.safelinks\.protection\.outlook\.com\//i;

/** The address that Defender wrapped, also when it did so twice. Without a good address inside, the word stays as it is. */
function unwrap(word: string) {
  const at = word.search(SAFE);
  if (at < 0) return word;
  const end = word.indexOf("reserved=0", at);
  const [before, link, behind] = [word.slice(0, at), word.slice(at, end < 0 ? undefined : end + 10), end < 0 ? "" : word.slice(end + 10)];
  let inner = link.replaceAll("&amp;", "&");
  for (let n = 0; n < 3 && SAFE.test(inner); n++) inner = URL.canParse(inner) ? (new URL(inner).searchParams.get("url") ?? "") : "";
  return /^https?:\/\/[^\s<>"]+$/i.test(inner) ? before + inner + behind : word;
}

/** Short links in a text of Exchange: takes off what Defender put round them, and says an address once that stands there twice. */
export function links(text: string): string {
  const parts = text.split(/([\s<>"]+)/); // the words, with what stands between them on the odd places
  for (let i = 0; i < parts.length; i += 2) parts[i] = unwrap(parts[i]!);
  for (let i = 0; i + 3 < parts.length; i += 2) {
    const address = parts[i + 2]!.replace(/^mailto:/i, "");
    if (parts[i + 1] !== "<" || parts[i + 3]![0] !== ">" || !/^(https?:\/\/|mailto:)./i.test(parts[i + 2]!)) continue;
    if (!parts[i]!.endsWith(address) && !parts[i]!.endsWith(address.replace(/\/$/, ""))) continue;
    parts[i + 1] = parts[i + 2] = "";
    parts[i + 3] = parts[i + 3]!.slice(1);
  }
  return parts.join("");
}

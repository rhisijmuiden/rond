/**
 * Every word that looks like a password, to warn the person who types it. Only the word: "password:" in front of it is not
 * in the answer. It can be wrong both ways, so it never stops anybody.
 */
// Without (?<!...): Safari 15 does not load a file that has it.
const NAMED = /(?:^|[^\p{L}\p{N}])(?:wachtwoord|ww|password|passwd|passphrase|pwd|pass|pincode|pin|token|secret|api[-_ ]?key)[^\S\n]{0,3}(?:is|=|:)[^\S\n]{0,3}(?:(["'`])([^\n]{4,80}?)\1|(\S{4,80}))/giu;
const MADE = [
  /\bgh[pousr]_\w{20,80}/, /\bAKIA[0-9A-Z]{16}\b/, /\bxox[abprs]-[\w-]{10,80}/, /\beyJ[\w-]{10,200}\.[\w-]{10,400}\.[\w-]{10,200}/, /-----BEGIN [A-Z ]{0,30}PRIVATE KEY-----/,
  /:\/\/[^\s/:@]{1,80}:[^\s/@]{1,80}@/, /\s--?(?:password|passwd|pass)[ =]\S{4,80}/,
  // Made to give a password to somebody: it opens for everybody who has the link.
  /\bhttps:\/\/share\.1password\.(?:com|eu|ca)\/s\S{1,300}/i, /\bhttps?:\/\/[^\s/]{1,200}\/#\/send\/\S{1,300}/i,
];
/** "wachtwoord: staat in de kluis" is no password, "wachtwoord: Zomer2026!" is, and so is one word with nothing behind it. */
const NO_PASSWORD = /^(?:kluis|onbekend|vergeten|geen|leeg|none|unknown|zelfde|same|verplicht|required)\W*$/i;

export function looksSecret(text: string): string[] {
  const found = MADE.flatMap((sign) => sign.exec(text)?.[0].trim() ?? []);
  for (const match of text.matchAll(NAMED)) {
    const value = match[2] ?? match[3]!;
    const mixed = /\p{N}|[^\p{L}\p{N}.,;:!?)"'`]|\p{Ll}\p{Lu}/u.test(value);
    const alone = /^[^\S\n]*(?:\n|$)/.test(text.slice(match.index + match[0].length));
    if (!NO_PASSWORD.test(value) && (match[1] || mixed || alone)) found.push(value);
  }
  return [...new Set(found)];
}

/** One mail as Graph gives it, and the message class ("String 0x001A"). */
export interface Mail {
  "@odata.type"?: string; from?: Who | null; sender?: Who | null; toRecipients?: Who[]; ccRecipients?: Who[]; isDraft?: boolean;
  internetMessageHeaders?: { name?: string | null; value?: string | null }[] | null;
}
interface Who { emailAddress?: { name?: string; address?: string } | null }

/** `automatic`: no person wrote it. `outside`: Exchange says it came from outside. `unsure`: something does not add up. */
export type Verdict = { address: string } | { why: "automatic" | "outside" | "unsure" | "notForUs" };

const plain = (who?: Who | null) => {
  const a = who?.emailAddress?.address?.trim() ?? "";
  return /^[!-?A-~]+@[!-?A-~]+$/.test(a) ? a.toLowerCase() : null; // ASCII only, tested before toLowerCase()
};

/** Did the person in From send this from a mailbox of our own organisation, to us? `own`: the addresses of the mailbox. */
export function judge(mail: Mail, messageClass: string | undefined, domains: string[], own: string[]): Verdict {
  const headers = (mail.internetMessageHeaders ?? []).map((h) => ({ name: (h.name ?? "").trim().toLowerCase(), value: (h.value ?? "").trim() }));
  const all = (name: string) => headers.filter((h) => h.name === name).map((h) => h.value);

  const from = plain(mail.from);

  // 1. Made by a program, passed on by a rule, or sent by the mailbox itself: then From is not a person who reports something.
  const automatic = headers.some(({ name, value }) =>
    (name === "auto-submitted" && !/^no\b/i.test(value)) || (name === "precedence" && /^(bulk|list|junk)\b/i.test(value)) ||
    name === "list-id" || name.startsWith("resent-") || name === "x-ms-exchange-message-is-ndr" || (name === "return-path" && value === "<>") ||
    name === "x-ms-exchange-inbox-rules-loop" || name === "x-ms-exchange-generated-message-source" ||
    (name === "x-ms-exchange-forwardingloop" && !value.startsWith("ForwardingHandled;")) ||
    (name === "x-ms-exchange-organization-autoforwarded" && value.toLowerCase() !== "false"));
  const program = from !== null && (own.includes(from) || /^(no-?reply|postmaster|microsoftexchange)/.test(from));
  if (automatic || program || (messageClass && !/^IPM\.Note(\.SMIME(\.MultipartSigned)?)?$/i.test(messageClass))
    || (mail["@odata.type"] ?? "#microsoft.graph.message") !== "#microsoft.graph.message") return { why: "automatic" };

  // 2. Exchange's own stamp, exactly once. The two others may be missing, but they may not say something else.
  const stamp = all("x-ms-exchange-organization-authas");
  if (stamp.length === 1 && stamp[0] !== "Internal") return { why: "outside" };
  const agrees = (name: string, value: string) => all(name).every((v) => v === value);
  if (mail.isDraft || stamp.length !== 1 || !agrees("x-ms-exchange-organization-messagedirectionality", "Originating")
    || !agrees("x-ms-exchange-crosstenant-fromentityheader", "Hosted")) return { why: "unsure" };

  // 3. The lock that does not lean on the stamp: only mail that another machine handed in has a result for SPF or its address.
  // And a flow (Power Automate) or a helper (Copilot) that writes in somebody's name says so itself.
  const results = all("authentication-results");
  if (results.length > 1 || results.some((v) => /=\?|\b(spf|compauth)=|\bdmarc=fail/i.test(v)) || all("received-spf").length
    || all("x-ms-exchange-authentication-results").length || all("x-ms-exchange-crosstenant-originalattributedtenantconnectingip").length
    || all("x-ms-mail-application").length) return { why: "unsure" };

  // 4. One plain address of ours, the same in From and Sender. 5. Written to us.
  if (!from || from !== plain(mail.sender) || !domains.includes(from.split("@")[1]!)) return { why: "unsure" };
  const to = [...(mail.toRecipients ?? []), ...(mail.ccRecipients ?? [])].map(plain);
  return to.some((a) => a && own.includes(a)) ? { address: from } : { why: "notForUs" };
}

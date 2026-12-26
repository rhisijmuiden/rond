import assert from "node:assert/strict";
import { test } from "node:test";
import { EXCHANGE, bounce, forged, holiday, inside, lines, outside, put, stranger, type Line } from "../../../packages/platform/test/mail-lines.ts";
import { judge, type Mail } from "../server/mailbox/judge.ts";

const JAN = "jan@example.com";
const jan = inside({ from: JAN });
const who = (address: string) => ({ emailAddress: { name: "Jan Jansen", address } });
const mail = (headers: Line[] | undefined, address = JAN, over: Partial<Mail> = {}): Mail => ({ from: who(address), sender: who(address), toRecipients: [who("support@example.com")], ccRecipients: [], isDraft: false, internetMessageHeaders: headers, ...over });
const without = (list: Line[], ...names: string[]) => list.filter((line) => !names.includes(line.name.toLowerCase()));
const plus = (list: Line[], text: string) => [...list, ...lines(text)];

const STAMP = "x-ms-exchange-organization-authas";
const DIRECTION = "x-ms-exchange-organization-messagedirectionality";
const ENTITY = "x-ms-exchange-crosstenant-fromentityheader";
const STAMPS = `X-MS-Exchange-Organization-AuthAs: Internal\nX-MS-Exchange-Organization-MessageDirectionality: Originating\nX-MS-Exchange-CrossTenant-FromEntityHeader: Hosted`;
const RESULT = "Authentication-Results";
/** A rule of Piet passes the mail of a stranger on, and keeps his name. */
const redirected = (from: string) => plus(without(outside({ from }, from === JAN ? forged : stranger), "received-spf"), "X-MS-Exchange-Inbox-Rules-Loop: piet@example.com\nResent-From: <piet@example.com>\nauto-submitted: auto-generated\nx-ms-exchange-generated-message-source: Mailbox Rules Agent");

const CASES: [what: string, mail: Mail, itemClass: string | undefined, outcome: string][] = [
  ["Outlook on a computer, on the web or on a phone", mail(jan), "IPM.Note", "ok"],
  ["a program that signs in over SMTP", mail(plus(without(jan, "thread-index"), "X-Mailer: PHPMailer 6.9.1\nX-ClientProxiedBy: AM0P000CA0001.EURP000.PROD.OUTLOOK.COM To AM0PR00MB0001.EURPRD00.PROD.OUTLOOK.COM")), "IPM.Note", "ok"],
  ["the results as they were until September 2026", mail(put(jan, RESULT, "dkim=none (message not signed) header.d=none;dmarc=none action=none header.from=example.com;")), "IPM.Note", "ok"],
  ["no results at all", mail(without(jan, "authentication-results")), "IPM.Note", "ok"],
  ["the two other stamps are not there", mail(without(jan, DIRECTION, ENTITY)), "IPM.Note", "ok"],
  ["signed", mail(jan), "IPM.Note.SMIME.MultipartSigned", "ok"],
  ["Graph gave no class", mail(jan), undefined, "ok"],
  ["the mailbox is in Cc, with capitals", mail(jan, JAN, { toRecipients: [who("piet@example.com")], ccRecipients: [who("Support@Example.com")] }), "IPM.Note", "ok"],

  ["from outside", mail(outside({ from: "eva@example.net" }), "eva@example.net"), "IPM.Note", "outside"],
  ["our address, forged, with our stamps on it", mail(outside({ from: JAN }, forged, STAMPS)), "IPM.Note", "outside"],
  ["the same, and Exchange leaves them on", mail(outside({ from: JAN }, forged, STAMPS, true)), "IPM.Note", "unsure"],
  ["the same, and those are the only ones", mail(plus(without(outside({ from: JAN }, forged), STAMP, DIRECTION, ENTITY), STAMPS)), "IPM.Note", "unsure"],
  ["no stamp", mail(without(jan, STAMP)), "IPM.Note", "unsure"],
  ["no lines at all: dragged into the mailbox", mail(undefined), "IPM.Note", "unsure"],
  ["a draft", mail(jan, JAN, { isDraft: true }), "IPM.Note", "unsure"],
  ["the direction says something else", mail(put(jan, DIRECTION, "Incoming")), "IPM.Note", "unsure"],
  ["the other organisation says something else", mail(put(jan, ENTITY, "Internet")), "IPM.Note", "unsure"],
  ["it went out and came back in", mail(put(jan, RESULT, "spf=none (sender IP is ) smtp.mailfrom=jan@example.com;")), "IPM.Note", "unsure"],
  ["only Received-SPF shows that", mail(plus(jan, "Received-SPF: None (protection.outlook.com: example.com does not designate permitted sender hosts)")), "IPM.Note", "unsure"],
  ["only the machine that handed it in", mail(plus(jan, "X-MS-Exchange-CrossTenant-OriginalAttributedTenantConnectingIp: TenantId=1;Ip=[192.0.2.1]")), "IPM.Note", "unsure"],
  ["the stamps twice", mail(plus(jan, STAMPS)), "IPM.Note", "unsure"],
  ["two results", mail(plus(jan, "Authentication-Results: dkim=none")), "IPM.Note", "unsure"],
  ["only the verdict of Microsoft about somebody outside", mail(put(jan, RESULT, "compauth=pass reason=100")), "IPM.Note", "unsure"],
  ["the results in a code", mail(put(jan, RESULT, "=?us-ascii?B?c3BmPWZhaWw=?=")), "IPM.Note", "unsure"],
  ["the results on another line", mail(plus(jan, "X-MS-Exchange-Authentication-Results: dkim=none")), "IPM.Note", "unsure"],
  ["DMARC failed", mail(put(jan, RESULT, "dkim=none header.d=none;dmarc=fail action=none header.from=example.com;")), "IPM.Note", "unsure"],
  ["a flow, or Copilot", mail(plus(jan, "x-ms-mail-application: Microsoft Power Automate")), "IPM.Note", "unsure"],
  ["on behalf of somebody else", mail(jan, JAN, { sender: who("piet@example.com") }), "IPM.Note", "unsure"],
  ["our domain in other letters", mail(jan, "jan@ｅｘａｍｐｌｅ.com"), "IPM.Note", "unsure"],
  ["another domain with our stamps", mail(jan, "jan@example.net"), "IPM.Note", "unsure"],
  ["how Exchange calls him inside", mail(jan, "/O=EXCHANGELABS/OU=EXCHANGE ADMINISTRATIVE GROUP/CN=RECIPIENTS/CN=0123-JAN"), "IPM.Note", "unsure"],
  ["not to the mailbox", mail(jan, JAN, { toRecipients: [who("piet@example.com")] }), "IPM.Note", "notForUs"],

  ["out of office", mail(holiday({ from: JAN })), "IPM.Note.Rules.OofTemplate.Microsoft", "automatic"],
  ["the same, only the class is left", mail(jan), "IPM.Note.Rules.OofTemplate.Microsoft", "automatic"],
  ["the same, only the lines are left", mail(holiday({ from: JAN })), "", "automatic"],
  ["a bounce", mail(bounce({ from: EXCHANGE }), EXCHANGE), "REPORT.IPM.Note.NDR", "automatic"],
  ["a rule passed on the mail of a stranger", mail(redirected("eva@example.net"), "eva@example.net"), "IPM.Note", "automatic"],
  ["the same with our address and stamps on it", mail(put(put(put(redirected(JAN), STAMP, "Internal"), ENTITY, "Hosted"), DIRECTION, "Originating")), "IPM.Note", "automatic"],
  ["a list", mail(plus(jan, "List-Id: <nieuws.example.com>")), "IPM.Note", "automatic"],
  ["a newsletter", mail(plus(jan, "Precedence: bulk")), "IPM.Note", "automatic"],
  ["passed on by the mailbox of a colleague", mail(plus(jan, "X-MS-Exchange-Organization-AutoForwarded: true")), "IPM.Note", "automatic"],
  ["no-reply in our own domain", mail(jan, "no-reply@example.com"), "IPM.Note", "automatic"],
  ["the postmaster of our own domain", mail(jan, "postmaster@example.com"), "IPM.Note", "automatic"],
  ["Exchange itself, with nothing else that says so", mail(jan, EXCHANGE), "IPM.Note", "automatic"],
  ["the mailbox itself", mail(jan, "Support@Example.com"), "IPM.Note", "automatic"],
  ["an invitation", mail(jan, JAN, { "@odata.type": "#microsoft.graph.eventMessageRequest" }), "IPM.Schedule.Meeting.Request", "automatic"],
  ["the same, and Graph gave no class", mail(jan, JAN, { "@odata.type": "#microsoft.graph.eventMessageRequest" }), undefined, "automatic"],
];

test("one line is enough to see that nobody wrote this mail, or that it was passed on", () => {
  const verdict = (line: string) => judge(mail(plus(jan, line)), "IPM.Note", ["example.com"], ["support@example.com"]);
  const said = ["Auto-Submitted: auto-replied", "Precedence: junk", "Resent-From: <piet@example.com>", "X-MS-Exchange-Message-Is-Ndr:", "Return-Path: <>", "X-MS-Exchange-Inbox-Rules-Loop: piet@example.com", "X-MS-Exchange-Generated-Message-Source: Mailbox Rules Agent", "X-MS-Exchange-ForwardingLoop: piet@example.com;1234"];
  for (const line of said) assert.deepEqual(verdict(line), { why: "automatic" }, line);
  const nothing = ["Auto-Submitted: no", "Precedence: first-class", "Return-Path: jan@example.com", "X-MS-Exchange-ForwardingLoop: ForwardingHandled;1234", "X-MS-Exchange-Organization-AutoForwarded: false"];
  for (const line of nothing) assert.deepEqual(verdict(line), { address: JAN }, line);
});

test("only a colleague who sent it from a mailbox of ours, to us, gets in", () => {
  for (const [what, one, itemClass, want] of CASES) {
    const verdict = judge(one, itemClass, ["example.com"], ["support@example.com"]);
    assert.equal("why" in verdict ? verdict.why : "ok", want, what);
    if ("address" in verdict) assert.equal(verdict.address, JAN);
  }
  // The sign for kelvin is an ordinary k in small letters.
  assert.deepEqual(judge(mail(jan, "jan@\u212aantine.example.com"), "IPM.Note", ["kantine.example.com"], ["support@example.com"]), { why: "unsure" });
});

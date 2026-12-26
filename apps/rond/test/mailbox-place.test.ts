import assert from "node:assert/strict";
import { test } from "node:test";
import { ids, isForward, numbers, place, plainAddress, plainSubject, type Known, type MailToPlace, type Sender } from "../server/mailbox/place.ts";

const TITLE = "Geen geluid op microfoon 2";
const S = `[#12] ${TITLE}`;
const TICKETS = [
  { id: 12, title: TITLE, reporterId: 1, reporterAddress: "Jan@Example.com" },
  { id: 7, title: "Lamp stuk", reporterId: 3, reporterAddress: "piet@example.com" },
  { id: 57, title: "[#12] Offerte: lampen", reporterId: 1, reporterAddress: "jan@example.com" },
  { id: 60, title: "Enc: geen beeld", reporterId: 1, reporterAddress: "jan@example.com" },
  { id: 61, title: "Van iemand die weg is", reporterId: null, reporterAddress: null },
];
const own = (letter: string) => `<${letter.repeat(32)}@example.com>`;
const [REPLY, NOTE, HIS, SEVEN, GONE, UNKNOWN] = ["a", "b", "9", "c", "d", "e"].map(own) as [string, string, string, string, string, string];
const FIRST = "<AS8PR01MB5678@eurprd01.prod.outlook.com>";
const STRANGE = "<DB9PR01MB9999@eurprd01.prod.outlook.com>";
const SENT: Record<string, { ticketId: number; answer: "reply" | "note" | null }> = {
  [REPLY]: { ticketId: 12, answer: "reply" },
  [NOTE]: { ticketId: 12, answer: "note" },
  [HIS]: { ticketId: 12, answer: null },
  [SEVEN]: { ticketId: 7, answer: "reply" },
  [GONE]: { ticketId: 99, answer: "reply" },
  [own("f")]: { ticketId: 57, answer: "reply" },
  [own("1")]: { ticketId: 60, answer: "reply" },
  [own("2")]: { ticketId: 61, answer: "reply" },
};
const known: Known = {
  sent: (id) => SENT[id],
  received: (id) => (id === FIRST ? { ticketId: 12 } : undefined),
  ours: (id) => /^<[0-9a-f]{32}@example\.com>$/.test(id),
  ticket: (id) => TICKETS.find((t) => t.id === id),
  mailbox: ["Support@Example.com"],
};
const jan: Sender = { id: 1, staff: false, address: "jan@example.com" };
const piet: Sender = { id: 3, staff: false, address: "piet@example.com" };
const anna: Sender = { id: 5, staff: true, address: "Anna@Example.com" };
const nobody: Sender = { id: null, staff: false, address: "nieuw@example.com" };

type More = Partial<Omit<MailToPlace, "subject" | "headers">> & { answers?: string; references?: string };
function put(subject: string, sender: Sender, { answers, references = answers, ...more }: More = {}) {
  const headers = [answers && { name: "In-Reply-To", value: answers }, references && { name: "References", value: references }].filter((h) => !!h);
  const at = place({ subject, headers, to: ["support@example.com"], line: false, ...more }, sender, known);
  return at.to === "new" ? "new" : at.to === "ticket" ? `${at.as} ${at.ticketId}` : `${at.why}${at.ticketId ? ` ${at.ticketId}` : ""}`;
}

test("which ticket a mail belongs to", () => {
  for (const [what, got, want] of [
    ["the reporter answers", put(`RE: ${S}`, jan, { answers: HIS, line: true }), "reply 12"],
    ["our id is only in References, below the one of somebody else", put(`RE: ${S}`, jan, { answers: STRANGE, references: `${REPLY} ${STRANGE}` }), "reply 12"],
    ["no headers, but number and title", put(`AW: ${S}`, jan), "reply 12"],
    ["only the number", put("[#12]", jan), "reply 12"],
    ["a known id, without a subject", put("", jan, { answers: REPLY }), "reply 12"],
    ["a known id, the number gone and words added", put(`Opgelost! ${TITLE}`, jan, { answers: REPLY }), "reply 12"],
    ["he adds something to his own first mail", put(`RE: ${TITLE}`, jan, { answers: FIRST }), "reply 12"],
    ["his first mail had TV as its subject", put("RE: TV", jan, { answers: FIRST }), "reply 12"],
    ["a title with a number in it", put("RE: [#57] [#12] Offerte: lampen", jan, { answers: own("f") }), "reply 57"],
    ["the same, headers gone", put("RE: [#57] [#12] Offerte: lampen", jan), "reply 57"],
    ["a title that begins like a prefix", put("RE: [#60] Enc: geen beeld", jan), "reply 60"],
    ["the same, number gone", put("RE: Enc: geen beeld", jan, { answers: own("1") }), "reply 60"],
    ["two numbers, one is the ticket of the id", put("Re: [#7] en [#12]", anna, { answers: REPLY }), "reply 12"],
    ["something new on top of an old mail", put("Printer doet het niet", jan, { answers: REPLY, line: true }), "new"],
    ["the same, headers gone", put("Printer doet het niet", jan, { line: true }), "new"],
    ["a first mail", put("Geen geluid", jan), "new"],
    ["another helpdesk", put("RE: [#12] Storing zender", anna), "new"],
    ["another helpdesk, a number that Rond does not have", put("[#4711] iets", jan), "new"],
    ["two numbers and nothing else to go by", put("Re: [#7] en [#12]", anna), "new"],
    ["the same, with our line in it", put("Re: [#7] en [#12]", anna, { line: true }), "whichReport"],
    ["number and id say something else", put("Re: [#7] Lamp stuk", anna, { answers: REPLY }), "whichReport 12"],
    ["the ticket was deleted", put("Re: [#99] weg", jan, { answers: GONE }), "whichReport"],
    ["the same, only our line shows it", put("Re: [#99] weg", jan, { line: true }), "whichReport"],
    ["from before a restore: that number is another ticket now", put("RE: [#12] Heel iets anders", jan, { answers: UNKNOWN }), "whichReport"],
    ["from before the update: no row, but number and title", put(`Re: ${S}`, jan, { answers: UNKNOWN }), "reply 12"],
    ["an id that somebody made up", put("Re: [#7] Lamp stuk", jan, { answers: UNKNOWN }), "notInReport 7"],
  ])
    assert.equal(got, want, what);
});

test("who may answer, and who reads it", () => {
  for (const [what, got, want] of [
    ["only the number, somebody else", put(`Re: ${S}`, piet), "notInReport 12"],
    ["a mail of Rond was passed on, and he may not see that ticket", put(`RE: FW: ${S}`, piet, { answers: STRANGE, references: `${REPLY} ${STRANGE}` }), "notInReport 12"],
    ["no account yet, and the reporter was deleted: that is not the same person", put("Re: [#61] Van iemand die weg is", nobody, { answers: own("2") }), "notInReport 61"],
    ["the reporter answers a note that was passed on to him", put(`Re: ${S}`, jan, { answers: NOTE }), "forwardedNote 12"],
    ["the same, headers gone: our line still says it", put(`Re: ${S}`, jan, { line: true, says: "note" }), "forwardedNote 12"],
    ["a colleague answers the words of the reporter", put(`Antw: ${S}`, anna, { answers: REPLY }), "reply 12"],
    ["a colleague answers a note", put(`Re: ${S}`, anna, { answers: NOTE }), "note 12"],
    ["a colleague answers a mail that went to the reporter", put(`RE: ${S}`, anna, { answers: HIS, line: true }), "note 12"],
    ["headers gone, our line says that the reporter gets it", put(`Re: ${S}`, anna, { line: true, says: "reply" }), "reply 12"],
    ["headers and line gone", put(`AW: ${S}`, anna), "note 12"],
    ["somebody else is in Cc", put(`RE: ${S}`, anna, { answers: REPLY, to: ["support@example.com", "piet@example.com"] }), "note 12"],
    ["an address that is not plain is somebody else", put(`RE: ${S}`, anna, { answers: REPLY, to: ["support@example.com", "anna@exam\u212ale.com"] }), "note 12"],
    ["she is in Cc herself", put(`RE: ${S}`, anna, { answers: REPLY, to: ["support@example.com", "anna@example.com"] }), "reply 12"],
    ["she passes it on to the mailbox", put(`FW: ${S}`, anna, { references: REPLY }), "note 12"],
    ["she answers all, the reporter too: he has it already", put(`RE: ${TITLE}`, anna, { answers: FIRST, to: ["support@example.com", "jan@example.com"] }), "reply 12"],
    ["she answers a note, with the reporter in Cc by mistake", put(`RE: ${S}`, anna, { answers: NOTE, to: ["support@example.com", "jan@example.com"] }), "note 12"],
    ["she answers a colleague who had our mail: what they say to each other stays with them", put(`RE: ${S}`, anna, { answers: STRANGE, references: `${REPLY} ${STRANGE}`, line: true, says: "reply" }), "note 12"],
    ["the same, and only the mail of that colleague is named", put(`RE: ${S}`, anna, { answers: STRANGE, line: true, says: "reply" }), "note 12"],
    ["the nearest mail decides", put(`RE: ${S}`, anna, { answers: FIRST, references: `${REPLY} ${FIRST}`, line: true, says: "reply" }), "note 12"],
  ])
    assert.equal(got, want, what);
  const all = { subject: `RE: ${S}`, headers: [], to: ["support@example.com", "jan@example.com"], line: false };
  assert.deepEqual(place(all, anna, known), { to: "ticket", ticketId: 12, as: "reply", hasIt: true });
});

test("subjects, numbers, ids and addresses", () => {
  assert.deepEqual(ids([{ name: "references", value: "<a@x>,<b@y>\r\n <c@z><d@w>" }, { name: "In-Reply-To", value: " <b@y> (Jan's message)" }]), ["<b@y>", "<d@w>", "<c@z>", "<a@x>"]);
  for (const [subject, want] of [[`RE: Re: AW: Antw.: [EXTERN] ${S}`, S], [`Re[2]: ${S}`, S], [`W.: ${S}`, S], [`RE : ${S}`, S], ["Wat: is dit", "Wat: is dit"], ["Reparatie: lamp", "Reparatie: lamp"]] as const) assert.equal(plainSubject(subject), want);
  for (const [subject, want] of [["FW: x", true], ["RE: Fwd: x", true], ["Doorst: x", true], ["[EXTERN] FW: x", true], ["RE: x", false], ["Fwiw: x", false]] as const) assert.equal(isForward(subject), want, subject);
  assert.deepEqual(numbers("RE: [#12] a [#12] [# 3] #4 [5]"), [12]);
  assert.equal(plainAddress("Jan@Example.com"), "jan@example.com");
  // Capital letters of other alphabets that become a plain letter: the Kelvin sign is one.
  for (const address of ["jan@\u212aiosk.example", "jan@ｅxample.com", "jan jansen@example.com", "jan", "", null]) assert.equal(plainAddress(address), null, String(address));
});

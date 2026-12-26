import assert from "node:assert/strict";
import { test } from "node:test";
import { links } from "../server/mailbox/links.ts";
import { MOST_TEXT, lineFor, newWords, words } from "../server/mailbox/words.ts";

const OURS = ["support@example.com", "Support", "[#12]"];
const quoted = (text: string) => text.replace(/^/gm, "> ");
/** The words that are new, for a mail that answers one of Rond. */
const cut = (text: string, ours = OURS) => newWords(text, { ours }).text;

test("the line on top is found again in both languages, and says who reads the answer", () => {
  for (const language of ["nl", "en"] as const)
    for (const answer of [undefined, "reply", "note"] as const) {
      const line = lineFor(language, answer);
      assert.ok(line.length <= 78, line); // or a mail program cuts it in two
      assert.deepEqual(newWords(`Ja.\n\n${line}\n\nrest`), { text: "Ja.", line: true, says: answer }, line);
      assert.deepEqual(newWords(`Ja.\n\n> ${line.replace(". ", ".\n> ")}\n>\n> rest`), { text: "Ja.", line: true, says: answer }, `${line} cut in two`);
    }
  assert.equal(newWords(`Ja.\n\n${lineFor("nl", "reply")} Alleen Rondmakers lezen het.`).says, "note", "in doubt a note");
  // Other helpdesks have such a line too.
  assert.deepEqual(newWords("Kijk eens\n\n##- Typ je antwoord boven deze regel -##\n\nBeste Jan", { opens: true }), { text: "Kijk eens\n\n##- Typ je antwoord boven deze regel -##\n\nBeste Jan", line: false, says: undefined });
});

/** What Rond sent, as Exchange makes text of it. The hidden line for the preview is gone, is there, or has its filler behind it: nobody knows. */
const sent = (language: "nl" | "en", preview = "") => {
  const [heading, text, words, button, footer] = {
    nl: ["Anna heeft een vraag voor je", "Met jouw antwoord kunnen we verder.", "Welke microfoon is het precies?\nEn staat het lampje aan?", "Openen in Rond", "Je krijgt deze mail omdat je dit hebt gemeld."],
    en: ["Anna has a question for you", "With your answer we can go on.", "Which microphone is it exactly?\nAnd is the light on?", "Open in Rond", "You get this mail because you reported this."],
  }[language];
  return [preview && `${heading}. ${words.replace(/\s+/g, " ")}${preview === "filler" ? "\u034f\u200c\u00a0".repeat(60) : ""}`, lineFor(language, language === "nl" ? "reply" : "note"), "Rond\u00a0\u00a0 Example FM", heading, text, words, `${button}<https://rond.example.com/tickets/12>`, footer].filter(Boolean).join("\n\n");
};
const HEAD = {
  nl: "Van: Support <support@example.com>\nVerzonden: maandag 21 december 2026 10:15\nAan: Jan Jansen <jan@example.com>\nOnderwerp: [#12] Geen geluid\n\n",
  en: "From: Support <support@example.com>\nSent: Monday, December 21, 2026 10:15 AM\nTo: Jan Jansen <jan@example.com>\nSubject: [#12] No sound\n\n",
};
const RULE = "_".repeat(32);
/** What each program puts between the answer and the mail below it. `above` = false: people type below it there. */
const PROGRAMS: [name: string, language: "nl" | "en", between: string, quote?: boolean, above?: false][] = [
  ["Outlook on Windows", "nl", HEAD.nl],
  ["Outlook on Windows", "en", HEAD.en],
  ["Outlook on the web", "nl", `${RULE}\n${HEAD.nl}`],
  ["Outlook on the web", "en", `${RULE}\n${HEAD.en}`],
  ["Outlook for Android", "nl", `Outlook voor Android<https://aka.ms/AAb9ysg> downloaden\n${RULE}\n${HEAD.nl}`],
  ["Outlook for Android", "en", `Get Outlook for Android<https://aka.ms/AAb9ysg>\n${RULE}\n${HEAD.en}`],
  ["Outlook for iPhone", "nl", `Verzonden vanaf Outlook voor iOS<https://aka.ms/o0ukef>\n${RULE}\n${HEAD.nl}`],
  ["Outlook for iPhone", "en", `Sent from Outlook for iOS<https://aka.ms/o0ukef>\n${RULE}\n${HEAD.en}`],
  ["Outlook on a Mac, without a header", "nl", ""],
  ["Mail on an iPhone", "nl", "Verstuurd vanaf mijn iPhone\n\n> Op 21 dec 2026 om 10:15 heeft Support <support@example.com> het volgende geschreven:\n> \n> \ufeff\n", true],
  ["Mail on an iPhone", "en", "Sent from my iPhone\n\n> On 21 Dec 2026, at 10:15, Support <support@example.com> wrote:\n> \n> \ufeff\n", true],
  ["Gmail", "nl", "Op ma 21 dec 2026 om 10:15 schreef Support van Example FM <\nsupport@example.com>:\n\n", true],
  ["Gmail", "en", "On Mon, Dec 21, 2026 at 10:15 AM Support of Example FM <support@example.com>\nwrote:\n\n", true],
  ["Samsung", "nl", `Verzonden vanaf mijn Galaxy\n\n\n-------- Oorspronkelijk bericht --------\n${HEAD.nl.replace("Verzonden", "Datum")}`],
  ["Samsung", "en", `Sent from my Galaxy\n\n\n-------- Original message --------\n${HEAD.en.replace("Sent", "Date")}`],
  ["Thunderbird", "nl", "Op 21-12-2026 om 10:15 schreef Support:\n", true],
  ["Thunderbird, below", "nl", "Op 21-12-2026 om 10:15 schreef Support:\n", true, false],
  ["Thunderbird, below", "en", "On 21/12/2026 10:15, Support wrote:\n", true, false],
  ["Thunderbird, below, and the mailbox has a name that Rond does not know", "nl", "Op 21-12-2026 om 10:15 schreef Geluidsdienst:\n", true, false],
  ["Mail for Windows", "nl", `Verzonden vanuit Mail voor Windows\n\nVan: Support\nVerzonden: maandag 21 december 2026 10:15\nAan: Jan Jansen\nOnderwerp: [#12] Geen geluid\n\n`],
  ["Outlook in German", "nl", "-----Ursprüngliche Nachricht-----\nVon: Support <support@example.com> \nGesendet: Montag, 21. Dezember 2026 10:15\nAn: Jan Jansen <jan@example.com>\nBetreff: [#12] Geen geluid\n\n"],
];
const TYPED = {
  nl: ["Het is de rode.\n\nHet lampje brandt niet.\n\nGroet,\nJan", "Ja", "De tijden zijn:\nVan: 10:00\nTot: 12:00", "Dit zie ik:\n[cid:image001.png@01DC7F2A.5B1C3D40]", "\u{1f44d}", "?", "Zie https://example.com/a?b=c:\n\n- eerst dit\n- dan dat:", "Mijn gegevens:\n\nNaam: Jan Jansen\nDatum: 21-12-2026\nTijd: 10:15\nE-mail: jan@example.com"],
  en: ["It is the red one.\n\nThe light is off.\n\nRegards,\nJan", "Yes", "The times are:\nFrom: 10:00\nTo: 12:00", "\u{1f44d}", "See https://example.com/a?b=c:\n\n- first this\n- then that:"],
};

test("of an answer only the new words are taken, whatever program it comes from", () => {
  for (const [program, language, between, quote, above] of PROGRAMS)
    for (const preview of ["", "shown", "filler"])
      for (const typed of TYPED[language]) {
        if (!between && preview === "shown") continue; // then nothing shows where it begins; that is why no note stands in that line
        const mail = between + (quote ? quoted(sent(language, preview)) : sent(language, preview));
        const text = above === false ? `${mail}\n\n${typed}` : `${typed}\n\n${mail}`;
        assert.equal(cut(text.replace(/\n/g, "\r\n")), typed, `${program} ${language} ${preview}`);
      }
});

test("a header in another language: by our name, or by a date", () => {
  assert.equal(cut(`Ja.\n\nVon: Support\nBetreff: Geen geluid\n\n${sent("nl")}`), "Ja.");
  assert.equal(cut(`Ja.\n\nVon: Geluidsdienst\nGesendet: Montag, 21. Dezember 2026 10:15\nAn: Jan Jansen\n\n${sent("nl")}`), "Ja.");
});

test("the same without our line, in Dutch and English", () => {
  for (const [program, language, between, quote, above] of PROGRAMS.filter(([name, , between]) => between && !name.includes("German"))) {
    if (above === false) continue; // then nobody can tell
    const rest = sent(language).slice(lineFor(language, language === "nl" ? "reply" : "note").length + 2);
    for (const typed of TYPED[language]) assert.equal(cut(`${typed}\n\n${between}${quote ? quoted(rest) : rest}`), typed, `${program} ${language}`);
  }
});

test("an answer without words of its own is empty, and one between the lines is not guessed", () => {
  const mail = HEAD.nl + sent("nl");
  for (const typed of ["", "--", "Verzonden vanaf mijn iPhone", "[cid:image001.png@01DC7F2A.5B1C3D40]\n\nVerzonden vanaf mijn iPhone", "[image]\n\nOutlook voor Android<https://aka.ms/AAb9ysg> downloaden\n" + RULE, "[https://images.example.com/a.png?x=1]"])
    assert.equal(cut(`${typed}\n\n${mail}`), "", typed);
  assert.equal(cut(`\n\n${mail.replace("precies?", "precies? De rode")}`), "");
  // With a > in front of the quoted lines it is certain what is new.
  const lines = `Op 21-12-2026 om 10:15 schreef Support:\n${quoted(sent("nl")).replace("precies?", "precies?\nDe rode.").replace("aan?", "aan?\nNee.")}`;
  assert.equal(cut(lines), "De rode.\nNee.");
});

test("typed below or between the quoted lines: that comes along, also when there is something on top", () => {
  const head = "Op 21-12-2026 om 10:15 schreef Support:\n";
  const between = quoted(sent("nl")).replace("precies?", "precies?\nDe rode.").replace("aan?", "aan?\nNee.");
  for (const typed of ["Hoi Anna,", "Zie mijn antwoorden hieronder.", "Groet,\nJan", "Hij doet het weer."]) {
    assert.equal(cut(`${typed}\n\n${head}${between}`), `${typed}\n\nDe rode.\nNee.`);
    for (const end of ["-- \nJan\nZaal 1", "Verzonden vanaf mijn iPhone"]) assert.equal(cut(`${typed}\n\n${head}${quoted(sent("nl"))}\n\nDe rode.\n\n${end}`), `${typed}\n\nDe rode.`, "but not a signature down there");
  }
  // Apple Mail has its own line behind the ">" as well. Then what looks like a header above it is what he wrote.
  const list = "Dit moet erop:\nDatum: 21 december\nVan: 10:00\nOnderwerp: Open dag";
  assert.equal(cut(`${list}\n\n${quoted(`${head}\n${sent("nl")}`)}`), list);
});

test("only a greeting, a signature or 'see below' above a mail: then the answer stands where Rond cannot see it", () => {
  const mail = sent("nl").replace("precies?", "precies?\nDe rode.");
  const withoutLine = mail.slice(lineFor("nl", "reply").length + 2);
  for (const typed of ["Hoi Anna,", "Hi all", "Hoi Anna,\n\nZie onder.\n\nGroet,\nJan", "Met vriendelijke groet,\n\nJan", "--\nJan", "Mijn antwoorden staan in rood", "See my answers below."]) {
    for (const below of [mail, withoutLine]) {
      assert.equal(cut(`${typed}\n\n${HEAD.nl}${below}`), "", typed);
      assert.equal(newWords(`${typed}\n\n${HEAD.nl}${below}`, { ours: OURS, files: 1 }).text, typed, "a photo is an answer");
    }
    assert.equal(cut(typed), typed, "nothing below it");
  }
  const long = `${"De lamp bij het raam is stuk. ".repeat(4)}Zie ook mijn opmerkingen hieronder.`;
  for (const typed of ["Hoi, nee.", "Hoi Anna, top!", "Zie hieronder de fout:\nE-13", "De lamp hangt onder het raam.", "Het lampje brandt in rood", long]) assert.equal(cut(`${typed}\n\n${HEAD.nl}${mail}`), typed);
});

test("typed right above our line, as it asks for: that comes along, and the hidden preview line does not", () => {
  for (const [program, language, between, quote, above] of PROGRAMS) {
    if (!between || above === false) continue; // that is on top, or below
    const line = `${quote ? "> " : ""}${lineFor(language, language === "nl" ? "reply" : "note")}`;
    for (const preview of ["", "shown", "filler"]) {
      const mail = (between + (quote ? quoted(sent(language, preview)) : sent(language, preview))).replace(line, () => `De rode.\n${line}`);
      assert.equal(cut(mail), "De rode.", `${program} ${language} ${preview}`);
      assert.equal(cut(`Hoi Anna,\n\n${mail}`), "Hoi Anna,\n\nDe rode.", `${program} ${language} ${preview}`);
    }
  }
});

test("another mail between his words and ours: that is the one he answers, and what stays out is said", () => {
  const head = (from: string) => `Van: ${from}\nVerzonden: maandag 21 december 2026 10:30\nAan: Jan Jansen <jan@example.com>\nOnderwerp: RE: [#12] Geen geluid\n\n`;
  const outlook = `${head("Piet <piet@example.com>")}Zeg maar niets tegen haar.\n\n${HEAD.nl}${sent("nl")}`;
  const line = lineFor("nl", "reply");
  const gmail = `Op ma 21 dec 2026 om 10:30 schreef Piet <piet@example.com>:\n\n${quoted(`Zeg maar niets tegen haar.\n\nOp ma 21 dec 2026 om 10:15 schreef Support <support@example.com>:\n\n${quoted(sent("nl"))}`)}`;
  for (const talk of [
    outlook,
    outlook.replace(line, `Hij doet dat altijd.\n${line}`), // typed where our line asks for it
    gmail,
    gmail.replace(/> Op ma.*\n> \n/, ""), // the program of Piet says nothing above our mail
    `-----Oorspronkelijk bericht-----\nZeg maar niets tegen haar.\n\n${sent("nl")}`,
  ]) {
    assert.deepEqual(newWords(`Goed.\n\n${talk}`, { ours: OURS, direct: false }), { text: "Goed.", line: true, says: undefined, cut: true });
    assert.equal(newWords(talk, { ours: OURS, direct: false }).text, "", "only what somebody else said");
  }
  assert.equal(newWords(`${head("Piet <piet@example.com>")}Zeg maar niets.`, { ours: OURS, direct: false }).text, "", "the same without our mail below it");
  // Not when he answers Rond: then he put that other mail in himself.
  assert.deepEqual(newWords(`Goed.\n\n${outlook}`, { ours: OURS }).text, `Goed.\n\n${head("Piet <piet@example.com>")}Zeg maar niets tegen haar.`);
  const pasted = { text: "Dit kreeg ik:", line: false, says: undefined, cut: true };
  assert.deepEqual(newWords(`Dit kreeg ik:\n\n${head("Winkel <info@example.net>").replace("[#12] ", "")}Uw abonnement is verlopen.`, { ours: OURS }), pasted);
  assert.equal("cut" in newWords(`Ja.\n\n${HEAD.nl}Welke microfoon?`, { ours: OURS }), false, "our own mail");
});

test("what looks like a header, a phone or our line but is what somebody wrote, stays", () => {
  const mail = HEAD.nl + sent("nl");
  const kept = [
    "Ik kreeg deze fout:",
    "Op 21-12-2026 om 09:00 kreeg ik dit van de computer:",
    "Het bestand staat klaar.\nVerstuurd via WeTransfer",
    'Wat betekent "Rond: typ je antwoord boven deze regel"?',
    "Dank je, het werkt.\n\nDe informatie in dit bericht is vertrouwelijk.",
    "Hallo,\n\nVan: 10:00\nTot: 12:00\nDatum: 21-12-2026\n\nKun je dat regelen?",
  ];
  for (const typed of kept) assert.equal(cut(`${typed}\n\n${mail}`), typed);
  assert.equal(cut(`Er is iets mis met de achtergrond, rond 10:15:\n\n${sent("nl")}`, ["support@example.com", "Rond"]), "Er is iets mis met de achtergrond, rond 10:15:");
  // A tip of Microsoft is nobody's words. A question about it is.
  const tip = "You don't often get email from jan@example.com. Learn why this is important<https://example.com/learn>";
  assert.equal(newWords(`${tip}\n\nDe printer doet het niet.`, { opens: true }).text, "De printer doet het niet.");
  assert.equal(newWords(`Er staat: ${tip}`, { opens: true }).text, `Er staat: ${tip}`);
  assert.equal(cut(`Ja.\n\n${HEAD.nl}${tip}\n\n${sent("nl")}`), "Ja.");
  assert.equal(cut(`Nu werkt het.\n\n${HEAD.nl}${lineFor("nl")}\n\nAnna schreef iets\n\n${quoted(mail)}`), "Nu werkt het.", "two mails of Rond below each other");
});

test("a mail that opens a ticket keeps what somebody passed on, without the line of a phone", () => {
  const passedOn = "Kun jij dit?\n\n---------- Forwarded message ---------\nVan: Klant <klant@example.net>\nDate: ma 21 dec 2026 om 10:15\nSubject: Vraag\nTo: <jan@example.com>\n\nKunnen jullie dit repareren?";
  assert.equal(newWords(passedOn, { opens: true }).text, passedOn);
  assert.equal(newWords(`Kijk.\n\n${HEAD.nl}${sent("nl")}`, { opens: true }).text, "Kijk.", "a mail of Rond is not passed on along with it");
  assert.equal(newWords("De printer rookt.\n\n--\nVerzonden vanaf mijn iPhone\n\nOutlook voor iOS downloaden", { opens: true }).text, "De printer rookt.");
});

test("a strange text does not keep the server busy", () => {
  const pieces = [" ", "\n", ":", ": ", "a ", "a:\n", "a@b.example ", "<", ">", "* ", "*", "-", "_", "[cid:", "<https:", "1 ", "12-12-2026 ", "\u034f", "Van: a@b.example\n", "Op 12-12-2026 10:15 schreef a@b.example\n", "wrote:\n", "sent from iphone ", "---- a wrote ----\n", "Rond: typ je antwoord boven deze regel. "];
  for (const piece of pieces) {
    const text = piece.repeat(Math.ceil(60_000 / piece.length));
    for (const mail of [text, `${text}\n${lineFor("nl")}\n${text}`, `${text}\nVan: x\nAan: y\nOnderwerp: z\n`, `Op 12-12-2026 10:15 schreef x <\n${text}`]) {
      const start = performance.now();
      links(mail);
      newWords(mail, { ours: OURS });
      assert.ok(performance.now() - start < 1000, `${JSON.stringify(piece)} took ${Math.round(performance.now() - start)} ms`);
    }
  }
});

const wrap = (url: string, region = "eur03", path = "") => `https://${region}.safelinks.protection.outlook.com/${path}?url=${encodeURIComponent(url)}&data=05%7C02%7Csupport%40example.com%7C0123&sdata=${"A".repeat(43)}%3D&reserved=0`;

test("a link that Defender rewrote becomes the real one, and one that stands there twice is said once", () => {
  const page = "https://www.example.com/handleiding?a=1&b=2";
  const script = wrap("javascript:alert(1)");
  for (const [text, want] of [
    [`zie de handleiding<${wrap(page)}> en dan`, `zie de handleiding<${page}> en dan`],
    [`${page}<${wrap(page)}>`, page],
    [`https://www.example.com<${wrap("https://www.example.com/")}>`, "https://www.example.com"],
    [`${wrap(page)}<${wrap(page)}>.`, `${page}.`],
    [`kijk op ${wrap(page)}.`, `kijk op ${page}.`],
    [`de handleiding (${wrap(page)}) helpt`, `de handleiding (${page}) helpt`],
    [`zie<${wrap(wrap(page, "nam12"))}>`, `zie<${page}>`],
    [`zie ${wrap(page).replaceAll("&", "&amp;")} hier`, `zie ${page} hier`],
    [`zie<${wrap(page).slice(0, 120)}`, `zie<${page}`],
    ["mail jan@example.com<mailto:jan@example.com>.", "mail jan@example.com."],
    [`eerst ${page} ${page} en dan`, `eerst ${page} ${page} en dan`],
    [`https://bank.example.com<${wrap("https://evil.example.net/")}>`, "https://bank.example.com<https://evil.example.net/>"],
    [`zie<${script}>`, `zie<${script}>`],
    ["a < b > c <d> </> <mailto:> x<https://>\r\n  *   text", "a < b > c <d> </> <mailto:> x<https://>\r\n  *   text"],
  ] as const)
    assert.equal(links(text), want);
});

test("title and text of a new ticket", () => {
  const make = (subject: string, text: string, files: boolean[] = [], language: "en" | "nl" = "nl") => words({ opens: true, subject, text, name: "Anna Smit", files: files.map((picture) => ({ picture })) }, language);
  assert.deepEqual(make("FW: RE: Geen geluid", "Hij doet niets.\r\n\r\n[cid:image001.png@01DC]\r\n\r\nGroet"), { title: "Geen geluid", body: "Hij doet niets.\n\nGroet", cut: false });
  assert.deepEqual(make("", "\nHi\nDe lamp is stuk."), { title: "De lamp is stuk.", body: "Hi\nDe lamp is stuk.", cut: false }, "no subject: the first line that says something");
  assert.deepEqual(make("TV", "Het beeld is weg."), { title: "Het beeld is weg.", body: "TV\n\nHet beeld is weg.", cut: false }, "too short for a title, but nothing gets lost");
  assert.deepEqual(make("?", "", [true]), { title: "Mail van Anna Smit", body: "(alleen een afbeelding)", cut: false });
  assert.deepEqual(make("Kapotte lamp", ""), { title: "Kapotte lamp", body: "(alleen een onderwerp)", cut: false });
  assert.deepEqual(make("", ""), { title: "Mail van Anna Smit", body: "(een lege mail)", cut: false }, "an administrator can make a report of it");
  assert.deepEqual(make("Factuur", "", [true, false], "en"), { title: "Factuur", body: "(only a file)", cut: false });
  assert.deepEqual(make("a\u202eb\u0007\nc d", "x\u202ey"), { title: "ab c d", body: "xy", cut: false }, "nothing that turns the reading direction");

  const long = `${"\u{1f600}".repeat(100)} einde`;
  const cutTitle = make(long, "tekst");
  assert.equal(cutTitle.title.length <= 120 && cutTitle.title.endsWith("\u{1f600}…"), true, "never half an emoji");
  assert.equal(cutTitle.body, `${long}\n\ntekst`);
  const text = make("Lang", "a".repeat(MOST_TEXT + 1));
  assert.deepEqual([text.body.length, text.cut], [MOST_TEXT, true]);
  assert.equal(make("Lang", "a".repeat(MOST_TEXT)).cut, false);
  const answer = { opens: false, name: "", files: [{ picture: true }] };
  assert.deepEqual(words({ ...answer, subject: null, text: "" }, "en"), { title: "", body: "(only a picture)", cut: false }, "an answer has no title");
  assert.deepEqual(words({ ...answer, subject: "RE: Kapotte lamp", text: "" }, "en"), { title: "", body: "Kapotte lamp", cut: false }, "but it can have a subject of its own");
});

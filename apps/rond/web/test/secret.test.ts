import assert from "node:assert/strict";
import { test } from "node:test";
import { looksSecret } from "../handbook/text/secret.ts";

// Tokens are invented, and stand here in two pieces: GitHub refuses a push with something that looks like a real one.
const TOKEN = "ghp" + "_abcdefghijklmnopqrstuvwxyz0123456789", KEY = "AKIA" + "IOSFODNN7EXAMPLE", PEM = "-----BEGIN OPENSSH " + "PRIVATE KEY-----";
const YES: [text: string, word: string][] = [
  ["Wachtwoord: Zomer2026!", "Zomer2026!"], ["wachtwoord = welkom", "welkom"], ["Inloggen met beheer, ww: geheim12", "geheim12"], ["password is hunter2", "hunter2"],
  ["Pincode: 4711", "4711"], ["PIN: 0000", "0000"], [`token: ${TOKEN}`, TOKEN], ["api-key=9f8e7d6c5b4a", "9f8e7d6c5b4a"], [`${KEY} staat erin`, KEY],
  ["ftp://beheer:Zomer26@10.0.0.12/map", "://beheer:Zomer26@"], ["mysql -u root --password=Zomer26 rond", "--password=Zomer26"], [PEM, PEM],
  [`Gebruik ${TOKEN} daar`, TOKEN], ["token: 9f8e7d6c5b4a", "9f8e7d6c5b4a"], ["Het wachtwoord is Zomer26 en dan verder", "Zomer26"], ["wachtwoord: 'welkom' en dan verder", "welkom"],
  ["Wachtwoord:\tcorrect-paard-batterij", "correct-paard-batterij"], ["password: 'Zomer 26'", "Zomer 26"], ["(ww: geheim12)", "geheim12)"],
  // Made to give a password to somebody: it opens for everybody who has the link.
  ["Hier: https://share.1password.com/s#EXAMPLE1234", "https://share.1password.com/s#EXAMPLE1234"], ["https://share.1password.eu/s#EXAMPLE1234", "https://share.1password.eu/s#EXAMPLE1234"],
  ["https://send.example.com/#/send/EXAMPLE/EXAMPLE1234", "https://send.example.com/#/send/EXAMPLE/EXAMPLE1234"],
];
const NO = [
  "Wachtwoord: in de kluis", "Wachtwoord: staat in de kluis", "Het wachtwoord staat in de kluis.", "Wachtwoord: kluis", "Wachtwoord vergeten? Vraag een collega.", "Vraag het wachtwoord aan de beheerder", "Vul bij Password: het nieuwe woord in",
  "Kies een wachtwoord van 12 tekens", "De pass is in de kast bij de deur", "Druk op Token maken", "Open https://proxy.example.lan:8000/", "10.0.0.12:8080", "Spin: 1200 toeren", "Compass: 1200",
  "ssh beheer@10.0.0.12", "Zet passthrough=ja in het bestand", "https://example.com/share/s1", "https://example.com/#/week/9f3a", "https://share.example.com/s#EXAMPLE",
];
const around = (text: string) => `Eerst dit.\n${text}\nDan dat.`;

test("what looks like a password: the word itself", () => {
  for (const [text, word] of YES) assert.equal(looksSecret(around(text))[0], word, text);
  for (const text of NO) assert.deepEqual(looksSecret(around(text)), [], text);
  assert.deepEqual(looksSecret("Wachtwoord: Zomer2026!\npassword: Zomer2026!\npin: 4711"), ["Zomer2026!", "4711"]);
});
test('nothing is left of it after "Take it out"', () => {
  for (const [text, word] of YES) assert.deepEqual(looksSecret(around(text.replace(word, "…"))), [], text);
});
test("no text makes it slow", () => {
  for (const nasty of ["a".repeat(200_000), "pass:".repeat(40_000), "eyJ".repeat(66_000), "://a:".repeat(40_000), " -password ".repeat(18_000), "ww: ".repeat(50_000), "-----BEGIN ".repeat(18_000), "pass   :   ".repeat(18_000), "https://".repeat(25_000), "https://share.1password.com/s ".repeat(6_000), "https://a/#/send/ ".repeat(11_000)]) {
    const at = performance.now();
    looksSecret(nasty);
    const took = performance.now() - at;
    assert.ok(took < 1000, `${nasty.slice(0, 11)} took ${took} ms`);
  }
});

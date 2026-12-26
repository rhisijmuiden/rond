import assert from "node:assert/strict";
import { test } from "node:test";
import { MailboxTrouble, type ListedFile } from "@rond/platform";
import { bring, chosen, cleanName, howMany } from "../server/mailbox/files.ts";
import { cleanPhoto } from "../server/mailbox/jpeg.ts";
import { readImage } from "../server/images.ts";
import { jpeg, png, webpLossy } from "./helpers.ts";

const MB = 1024 * 1024;
const gif = (width: number, height: number) => Buffer.concat([Buffer.from("GIF89a"), Buffer.from([width & 255, width >> 8, height & 255, height >> 8])]);

type Sent = { name?: string | null; type?: string; kind?: string; data?: Buffer; size?: number; fails?: Error };
/** The files of one mail, and what Rond asked for. */
function mailWith(...files: Sent[]) {
  const asked: { id: string; atMost: number }[] = [];
  const list = files.map(({ name = null, type = "application/octet-stream", kind = "fileAttachment", data, size = data?.length ?? 1000 }, n): ListedFile => ({ "@odata.type": `#microsoft.graph.${kind}`, id: String(n), name, contentType: type, size }));
  const graph = {
    files: async () => list,
    file: async (_mailbox: string, _id: string, id: string, atMost: number) => {
      asked.push({ id, atMost });
      const { data = Buffer.from("x"), fails } = files[Number(id)]!;
      if (fails) throw fails;
      return data.length > atMost ? null : data;
    },
  };
  return { graph, asked, bring: (last = false) => bring(graph, "support@example.com", "m", last) };
}
const names = (list: { name: string }[]) => list.map((file) => file.name);

test("pictures and the files of the list come along, the rest is named", async () => {
  const { bring, asked } = mailWith(
    { name: "scherm.png", type: "image/png", data: png() },
    { name: "foto", type: "image/webp", data: webpLossy() },
    { name: "Offerte.PDF", data: Buffer.from("%PDF") },
    { name: "plan.xlsm" },
    { name: "x.html", type: "text/html" },
    { name: "geen.png", type: "image/png", data: Buffer.from("<html>") },
    { name: "half.jpg", type: "image/jpeg", data: jpeg().subarray(0, 60) },
    { name: "poster.png", type: "image/png", data: png(10_000, 6000) },
    { name: "map.pdf", kind: "referenceAttachment" },
    { name: "mail", kind: "itemAttachment", type: "message/rfc822" },
    { name: "smime.p7s" },
    { name: "~WRD0001.jpg", type: "image/jpeg" },
    { name: "logo.png", type: "image/png", data: png(120, 40) },
    { name: "lijn.gif", type: "image/gif", data: gif(600, 1) },
    { name: "film.gif", type: "image/gif", data: gif(400, 300) },
  );
  const along = await bring();
  assert.deepEqual(along.taken.map(({ name, type, width, height, small }) => [name, type, width, height, small]), [
    ["scherm.png", "image/png", 640, 480, false],
    ["foto", "image/webp", 640, 480, false],
    ["Offerte.pdf", "file", 0, 0, false],
    ["logo.png", "image/png", 120, 40, true],
  ]);
  const why: Record<string, string> = { "poster.png": "size", "map.pdf": "link" };
  assert.deepEqual(along.left, ["plan.xlsm", "x.html", "geen.png", "half.jpg", "poster.png", "map.pdf", "mail", "film.gif"].map((name) => ({ name, why: why[name] ?? "kind" })));
  assert.deepEqual(asked.map((one) => one.id), ["0", "1", "2", "5", "6", "7", "12", "13", "14"], "what stays out is not fetched");
  assert.equal(howMany(along), 11);
});

test("a small picture stays out, unless there is nothing else", async () => {
  const logo = { name: "logo.png", type: "image/png", data: png(120, 40) };
  const only = await mailWith(logo).bring();
  assert.deepEqual([names(chosen(only, "").taken), chosen(only, "").small], [["logo.png"], 0]);
  assert.deepEqual([names(chosen(only, "Hoi").taken), chosen(only, "Hoi").small], [[], 1]);
  const more = await mailWith(logo, { name: "a.pdf" }).bring();
  assert.deepEqual([names(chosen(more, "").taken), chosen(more, "").small], [["a.pdf"], 1]);
  // The line between the two: a side of 32 and 20,000 in all.
  for (const [width, height, small] of [[31, 5000, true], [32, 5000, false], [100, 199, true], [100, 200, false]] as const)
    assert.equal((await mailWith({ name: "a.png", data: png(width, height) }).bring()).taken[0]!.small, small, `${width}x${height}`);
});

test("at most 20 files and 35 MB, and 10 MB for a picture", async () => {
  const logo = { name: "logo.png", data: png(20, 20) };
  const many = await mailWith(logo, ...Array.from({ length: 22 }, (_, n) => ({ name: `${n}.txt` })), logo).bring();
  assert.deepEqual([many.taken.length, many.left], [21, ["20.txt", "21.txt", "logo.png"].map((name) => ({ name, why: "count" }))]);
  const pictures = [{ name: "a.png", type: "image/png", size: 11 * MB }, { name: "b.png", type: "image/png", size: 1000, data: Buffer.alloc(11 * MB) }];
  // Microsoft counts some bytes more than there are in the file: the last one just fits.
  const big = mailWith({ name: "a.zip", size: 36 * MB }, ...pictures, { name: "b.zip", data: Buffer.alloc(30 * MB) }, { name: "c.zip", data: Buffer.alloc(6 * MB) }, { name: "d.zip", size: 5 * MB + 260, data: Buffer.alloc(5 * MB) });
  const along = await big.bring();
  assert.deepEqual([names(along.taken), along.left], [["b.zip", "d.zip"], ["a.zip", "a.png", "b.png", "c.zip"].map((name) => ({ name, why: "size" }))]);
  assert.deepEqual(big.asked.map((one) => one.atMost / MB), [10, 35, 5]);
});

test("a file that does not come is tried again, and named the last time", async () => {
  const broken = new Error("broken");
  const files: Sent[] = [{ name: "a.pdf" }, { name: "b.pdf", fails: broken }, { name: "Foto.jpg (scan in progress)" }];
  await assert.rejects(mailWith(...files).bring(), broken);
  await assert.rejects(mailWith(files[2]!).bring(), /Defender/);
  await assert.rejects(mailWith({ name: "c.pdf", size: 5000, data: Buffer.alloc(0) }).bring(), /empty/);
  const along = await mailWith(...files).bring(true);
  assert.deepEqual([names(along.taken), along.left.map((file) => file.why)], [["a.pdf"], ["failed", "failed"]]);

  const list = { files: () => Promise.reject(broken), file: async () => null };
  await assert.rejects(bring(list, "support@example.com", "m", false), broken);
  assert.deepEqual((await bring(list, "support@example.com", "m", true)).left, [{ name: "", why: "failed" }], "nobody knows which files there were");
  // Microsoft keeps Rond out: that is not the fault of this file, also not the last time.
  const denied = new MailboxTrouble(502, "mailbox_denied");
  await assert.rejects(mailWith({ name: "a.pdf", fails: denied }).bring(true), denied);
});

test("an encrypted mail is locked, one that is only signed is not", async () => {
  for (const name of ["message.rpmsg", "message_v2.rpmsg", "smime.p7m"]) assert.equal((await mailWith({ name }).bring()).locked, true, name);
  const signed = await mailWith({ name: "smime.p7m", type: "multipart/signed" }).bring();
  assert.deepEqual([signed.locked, signed.left], [false, []], "nobody misses the signature");
});

test("the name of a file is only words", () => {
  for (const [given, want] of [
    ["../../etc/passwd", "passwd"],
    ["C:\\map\\Offerte café.PDF", "Offerte café.pdf"],
    ["\u200b.htaccess", "htaccess"],
    ["fdp.\u202eexe.pdf", "fdp.exe.pdf"],
    ["cafe\u0301.pdf. ", "caf\u00e9.pdf"],
    ['a<b>"c|?.txt', "a_b__c__.txt"],
    [`${"a".repeat(200)}.pdf`, `${"a".repeat(80)}.pdf`],
    ["", "attachment"],
    [null, "attachment"],
  ] as const)
    assert.equal(cleanName(given).name, want);
});

test("a photo loses its location and keeps the way that it is turned", () => {
  // EXIF as a phone writes it: the turn (0x0112) and the place (0x8825), little-endian.
  const exif = (turn: number) =>
    Buffer.concat([Buffer.from("Exif\0\0II*\0", "latin1"), Buffer.from([8, 0, 0, 0, 2, 0, 0x12, 1, 3, 0, 1, 0, 0, 0, turn, 0, 0, 0, 0x25, 0x88, 4, 0, 1, 0, 0, 0, 38, 0, 0, 0, 0, 0, 0, 0]), Buffer.from("52.4583N 4.6067E")]);
  const part = (marker: number, content: Buffer) => Buffer.concat([Buffer.from([0xff, marker, (content.length + 2) >> 8, (content.length + 2) & 255]), content]);
  const photo = (turn: number) => Buffer.concat([Buffer.from([0xff, 0xd8]), part(0xe1, exif(turn)), part(0xfe, Buffer.from("52.4583N")), jpeg(4000, 3000).subarray(2), jpeg(100, 100), Buffer.from("52.4583N behind the end")]);

  const lying = cleanPhoto(photo(6))!;
  assert.equal(lying.turn, 6);
  assert.equal(lying.data.includes("52.4583N"), false);
  assert.deepEqual(readImage((at, length) => lying.data.subarray(at, at + length)), { type: "image/jpeg", width: 4000, height: 3000 });
  assert.equal(cleanPhoto(lying.data)!.turn, 6, "still in the picture, for who shows it");
  assert.equal(cleanPhoto(photo(1))!.turn, 1);
  // How the colours are stored stays. A small picture goes: it can be of before somebody cut something off.
  const jfif = Buffer.concat([Buffer.from("JFIF\0"), Buffer.from([1, 2, 0, 0, 72, 0, 72, 1, 1]), Buffer.from("tiny")]);
  const parts = [part(0xe0, jfif), part(0xe2, Buffer.from("ICC_PROFILE\0 colours")), part(0xee, Buffer.from("Adobe colours")), part(0xe2, Buffer.from("MPF\0 another picture"))];
  const { data } = cleanPhoto(Buffer.concat([Buffer.from([0xff, 0xd8]), ...parts, jpeg().subarray(2)]))!;
  assert.deepEqual(["JFIF", "tiny", "ICC_PROFILE\0 colours", "Adobe colours", "MPF"].map((what) => data.includes(what)), [true, false, true, true, false]);
  assert.deepEqual(cleanPhoto(data)!.data, data, "it is still a whole photo");
  assert.equal(cleanPhoto(Buffer.from("ffd8ffe1", "hex")), null);
  assert.equal(cleanPhoto(png()), null);
  assert.equal(cleanPhoto(Buffer.concat([Buffer.from("ff"), jpeg().subarray(2)])), null);
  assert.equal(cleanPhoto(Buffer.concat([Buffer.from("ffd8", "hex"), Buffer.from("ffda0002".repeat(6000), "hex")])), null, "parts without an end, that fill the memory");
});

test("a photo that lies on its side has the size that people see", async () => {
  const exif = Buffer.concat([Buffer.from("Exif\0\0MM\0*", "latin1"), Buffer.from([0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0])]);
  const photo = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0, exif.length + 2]), exif, jpeg(4000, 3000).subarray(2)]);
  const { taken } = await mailWith({ name: "IMG_1.JPG", type: "image/jpeg", data: photo }).bring();
  assert.deepEqual([taken[0]!.name, taken[0]!.width, taken[0]!.height], ["IMG_1.jpg", 3000, 4000]);
});

/** The size and kind of a picture come from bytes that anyone can make up. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readImage } from "../server/images.ts";
import { jpeg, png, webpExtended, webpLossless, webpLossy } from "./helpers.ts";

const imageIn = (data: Buffer) => readImage((at, length) => data.subarray(at, at + length));
const samples = { png, jpeg, progressive: (w?: number, h?: number) => jpeg(w, h, 0xc2), webpLossy, webpLossless, webpExtended };

test("reads the size of every kind", () => {
  for (const [name, make] of Object.entries(samples)) {
    for (const [width, height] of [[1, 1], [640, 480], [2560, 1], [16383, 16383]] as const) {
      const image = imageIn(make(width, height));
      assert.deepEqual([image?.width, image?.height], [width, height], name);
      assert.equal(image!.type, name.startsWith("webp") ? "image/webp" : name === "png" ? "image/png" : "image/jpeg");
    }
  }
  assert.deepEqual(imageIn(png(4_000_000_000, 7)), { type: "image/png", width: 4_000_000_000, height: 7 }, "too large is for the caller to say");
});

test("something else, or half a file, is no picture", () => {
  for (const data of [Buffer.alloc(0), Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"), Buffer.from("GIF89a".padEnd(50, "\0")), Buffer.alloc(500, 0xff), Buffer.from("RIFF0000WAVEfmt ".padEnd(60, "\0"))])
    assert.equal(imageIn(data), null, data.toString("latin1", 0, 12));
  for (const [name, make] of Object.entries(samples)) {
    const whole = make(300, 200);
    for (let length = 0; length <= whole.length; length++) {
      const image = imageIn(whole.subarray(0, length));
      if (image) assert.deepEqual([image.width, image.height], [300, 200], `${name}, first ${length} bytes`);
    }
    assert.equal(imageIn(whole.subarray(0, 20)), null, name);
  }
});

test("made-up content never crashes or keeps it busy", () => {
  // A segment that says it is shorter than its own length, over and over.
  for (const length of ["0000", "0001"]) assert.equal(imageIn(Buffer.concat([Buffer.from("ffd8", "hex"), Buffer.from(`ffe1${length}`.repeat(1000), "hex")])), null);
  assert.equal(imageIn(Buffer.concat([Buffer.from("ffd8ffda0004", "hex"), jpeg()])), null, "picture data before a size");
  let seed = 1;
  const random = () => (seed = (seed * 48271) % 2147483647);
  for (const make of Object.values(samples)) {
    for (let i = 0; i < 3000; i++) {
      const data = Buffer.from(make());
      for (let n = random() % 6; n >= 0; n--) data[random() % data.length] = random() & 255;
      const image = imageIn(data);
      if (image) assert.ok(Number.isInteger(image.width) && image.width >= 0 && Number.isInteger(image.height) && image.height >= 0);
    }
  }
  for (const filler of ["ffe10002", "ffffffff"]) {
    const data = Buffer.concat([Buffer.from("ffd8", "hex"), Buffer.from(filler.repeat(2_500_000), "hex")]);
    let pieces = 0;
    assert.equal(readImage((at, length) => (pieces++, data.subarray(at, at + length))), null);
    assert.ok(pieces < 10_000, `${pieces} pieces of a file full of ${filler}`);
  }
});

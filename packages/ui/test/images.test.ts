import assert from "node:assert/strict";
import { test } from "node:test";
import { fitWithin, redraw, renamed, tileOf } from "../src/images.ts";

const fit = (width: number, height: number, longest: number) => Object.values(fitWithin({ width, height }, longest));

test("large pictures shrink, small ones stay as they are", () => {
  assert.deepEqual(fit(4032, 3024, 1920), [1920, 1440], "a photo");
  assert.deepEqual(fit(3024, 4032, 1920), [1440, 1920]);
  assert.deepEqual(fit(3840, 2160, 2560), [2560, 1440], "a screen");
  assert.deepEqual(fit(1170, 2532, 2560), [1170, 2532], "a phone");
  assert.deepEqual(fit(2560, 2560, 2560), [2560, 2560]);
});

test("a long capture stays wide enough to read", () => {
  assert.deepEqual(fit(1440, 12_000, 2560), [960, 8000]);
  assert.deepEqual(fit(1080, 2400, 1920), [960, 2133]);
  assert.deepEqual(fit(800, 9000, 2560), [800, 9000]);
  assert.deepEqual(fit(1440, 40_000, 2560), [576, 16_000], "but not without end");
  assert.deepEqual(fit(20_000, 0.1, 2560), [16_000, 1], "never less than one pixel");
});

test("a tile shows the top of a picture, and is never a stripe", () => {
  const tile = (width: number, height: number) => {
    const { part, size } = tileOf({ width, height });
    return [part.width, part.height, size.width, size.height];
  };
  assert.deepEqual(tile(1920, 1440), [1920, 1440, 384, 288]);
  assert.deepEqual(tile(1440, 1920), [1440, 1920, 288, 384]);
  assert.deepEqual(tile(960, 8000), [960, 1920, 288, 576]);
  assert.deepEqual(tile(8000, 960), [1920, 960, 576, 288]);
  assert.deepEqual(tile(200, 150), [200, 150, 200, 150], "a small one is not blown up");
});

test("the name says what the file is now", () => {
  assert.equal(renamed("IMG_1234.HEIC", "image/jpeg"), "IMG_1234.jpg");
  assert.equal(renamed("scherm.v2.png", "image/png"), "scherm.v2.png");
  assert.equal(renamed("foto", "image/jpeg"), "foto.jpg");
  assert.equal(renamed(".png", "image/png"), "image.png");
});

/** Sends a PNG through a browser that can do nothing but tell how large what it draws becomes. Gives the sizes that were drawn as well. */
async function redrawn(width: number, height: number, bytes: (type: string, width: number) => number | null) {
  const drawn: string[] = [];
  const createElement = () => ({
    width: 0,
    height: 0,
    getContext: () => ({ drawImage: (_source: unknown, ...[, , , , , , w, h]: number[]) => void drawn.push(`${w}x${h}`), fillRect: () => undefined }),
    toBlob(done: (blob: Blob | null) => void, type: string) {
      const size = bytes(type, this.width);
      done(size === null ? null : new Blob([new Uint8Array(size)], { type }));
    },
  });
  Object.assign(globalThis, { document: { createElement }, createImageBitmap: async () => ({ width, height }) });
  return { ...(await redraw(new File([], "scherm.png", { type: "image/png" }))), drawn };
}

test("a screenshot that is too large as a PNG becomes a JPEG, just as sharp", async () => {
  const { picture, small, drawn } = await redrawn(3840, 2160, (type) => (type === "image/png" ? 3 : 0.5) * 1024 * 1024);
  assert.equal(picture.name, "scherm.jpg");
  assert.ok(small);
  assert.deepEqual(drawn, ["2560x1440", "512x288"]);
});

test("a picture of which no small version can be made is sent without one", async () => {
  const { picture, small } = await redrawn(1920, 1080, (_type, width) => (width === 1920 ? 1024 * 1024 : null));
  assert.equal(picture.name, "scherm.png");
  assert.equal(small, null);
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { fitWithin, renamed } from "../src/images.ts";

test("large pictures shrink to 2560 pixels, small ones stay as they are", () => {
  assert.deepEqual(fitWithin(4032, 3024), { width: 2560, height: 1920 });
  assert.deepEqual(fitWithin(3024, 4032), { width: 1920, height: 2560 });
  assert.deepEqual(fitWithin(1170, 2532), { width: 1170, height: 2532 });
  assert.deepEqual(fitWithin(2560, 2560), { width: 2560, height: 2560 });
  assert.deepEqual(fitWithin(20000, 3), { width: 2560, height: 1 }, "never less than one pixel");
});

test("the name says what the file is now", () => {
  assert.equal(renamed("IMG_1234.HEIC", "image/jpeg"), "IMG_1234.jpg");
  assert.equal(renamed("scherm.v2.png", "image/png"), "scherm.v2.png");
  assert.equal(renamed("foto", "image/jpeg"), "foto.jpg");
  assert.equal(renamed(".png", "image/png"), "image.png");
});

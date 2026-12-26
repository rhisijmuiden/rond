// Takes location, camera, date, comments, the hidden small pictures and everything after the end out of a JPEG, without
// decoding it and without a library. The picture itself stays the same, byte for byte.

/** `turn` is how a phone wants the photo shown (EXIF, 1 to 8). From 5 on, width and height change places. */
export type Cleaned = { data: Buffer; turn: number };

const starts = (b: Buffer, s: string, at = 0) => b.length >= at + s.length && b.toString("latin1", at, at + s.length) === s;

/** Null when it is not a whole JPEG. */
export function cleanPhoto(b: Buffer): Cleaned | null {
  try {
    return starts(b, "\xff\xd8") ? cleanJpeg(b) : null;
  } catch (err) {
    if (err instanceof RangeError) return null; // a damaged file that points outside itself
    throw err;
  }
}

/** The way a photo has to be turned, from the TIFF part of EXIF; 0 when it isn't there. */
function turnOf(t: Buffer): number {
  if (t.length < 8 || (!starts(t, "II*\0") && !starts(t, "MM\0*"))) return 0;
  const little = t[0] === 0x49;
  const u16 = (o: number) => (little ? t.readUInt16LE(o) : t.readUInt16BE(o));
  const at = little ? t.readUInt32LE(4) : t.readUInt32BE(4);
  if (at + 2 > t.length) return 0;
  const count = u16(at);
  for (let k = 0, o = at + 2; k < count && o + 12 <= t.length; k++, o += 12) if (u16(o) === 0x0112) return u16(o + 8) <= 8 ? u16(o + 8) : 0;
  return 0;
}

/** EXIF with nothing in it but the turn. */
const turnOnly = (turn: number) =>
  Buffer.concat([Buffer.from([0xff, 0xe1, 0x00, 0x22]), Buffer.from("Exif\0\0MM\0*", "latin1"), Buffer.from([0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, turn, 0, 0, 0, 0, 0, 0])]);

function cleanJpeg(b: Buffer): Cleaned | null {
  const out: Buffer[] = [];
  let turn = 0;
  let scans = 0;
  let i = 2;
  const done = () => (scans ? { data: Buffer.concat([Buffer.from([0xff, 0xd8]), ...(turn > 1 ? [turnOnly(turn)] : []), ...out, Buffer.from([0xff, 0xd9])]), turn: turn || 1 } : null);
  while (i + 3 < b.length) {
    if (b[i] !== 0xff) return done(); // rubbish between the parts: what came before it is kept
    const marker = b[i + 1]!;
    if (marker === 0xff) {
      i++; // filling
      continue;
    }
    if (marker === 0xd9) return done();
    if (marker <= 0x01 || (marker >= 0xd0 && marker <= 0xd8)) return null;
    const size = b.readUInt16BE(i + 2);
    const end = i + 2 + size;
    if (size < 2 || end > b.length) return done();
    const data = b.subarray(i + 4, end);
    if (marker === 0xe1 && starts(data, "Exif\0\0")) turn = turnOf(data.subarray(6)) || turn;
    if (marker === 0xe0) {
      // JFIF can carry a small picture as well: only its first 14 bytes, with "no small picture".
      if (starts(data, "JFIF\0") && data.length >= 14) {
        const jfif = Buffer.from(b.subarray(i, i + 18));
        jfif.writeUInt16BE(16, 2);
        jfif[16] = jfif[17] = 0;
        out.push(jfif);
      }
    } else if (
      ((marker < 0xe0 || marker > 0xef) && marker !== 0xfe) || // everything that is the picture; 0xfe is a comment
      (marker === 0xe2 && starts(data, "ICC_PROFILE\0")) || // colours
      (marker === 0xee && starts(data, "Adobe")) // how the colours are stored
    )
      out.push(b.subarray(i, end));
    i = end;
    if (marker !== 0xda) continue;
    // The picture data runs to the next marker that is not part of it.
    scans++;
    const from = i;
    for (;;) {
      i = b.indexOf(0xff, i);
      if (i < 0 || i + 1 >= b.length) {
        i = b.length;
        break;
      }
      const next = b[i + 1]!;
      if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) i += 2;
      else if (next === 0xff) i++;
      else break;
    }
    out.push(b.subarray(from, i));
  }
  return done();
}

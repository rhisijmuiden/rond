import { closeSync, openSync, readSync } from "node:fs";

export interface ImageInfo {
  type: "image/png" | "image/jpeg" | "image/webp";
  width: number;
  height: number;
}

/** Gives a piece of a file, shorter when the file ends there. */
type Read = (at: number, length: number) => Buffer;

/**
 * Kind and size in pixels of a PNG, JPEG or WebP, read from the content. Null when it is something else or the header is
 * not complete. Anyone can send anything here, so every read is checked against the length first.
 */
export function readImage(read: Read): ImageInfo | null {
  const start = read(0, 33);
  return readPng(start) ?? readWebp(start) ?? readJpeg(read);
}

/** Reads only the few pieces it needs, however large the file is. */
export function readImageFile(path: string): ImageInfo | null {
  const file = openSync(path, "r");
  try {
    return readImage((at, length) => {
      const piece = Buffer.alloc(length);
      return piece.subarray(0, readSync(file, piece, 0, length, at));
    });
  } finally {
    closeSync(file);
  }
}

const PNG_SIGNATURE = Buffer.from("89504e470d0a1a0a", "hex");

function readPng(d: Buffer): ImageInfo | null {
  // Signature (8), then the IHDR block: length (4), name (4), width (4), height (4), five more bytes and a checksum (4).
  if (d.length < 33 || !d.subarray(0, 8).equals(PNG_SIGNATURE) || d.toString("latin1", 12, 16) !== "IHDR") return null;
  return { type: "image/png", width: d.readUInt32BE(16), height: d.readUInt32BE(20) };
}

/** Far more parts than a real picture has before its size. Without a limit a file full of padding keeps the server busy. */
const MAX_JPEG_PARTS = 5_000;

function readJpeg(read: Read): ImageInfo | null {
  if (read(0, 2).toString("hex") !== "ffd8") return null;
  let at = 2;
  for (let part = 0; part < MAX_JPEG_PARTS; part++) {
    // Marker (2), length (2) and, in the part that starts the picture, bits (1), height (2) and width (2).
    const d = read(at, 9);
    if (d.length < 4 || d[0] !== 0xff) return null;
    const marker = d[1]!;
    // Bytes to fill up with, and markers without content.
    if (marker === 0xff) at += 1;
    else if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) at += 2;
    else {
      const length = d.readUInt16BE(2); // counts its own two bytes
      // C0 to CF start the picture, except three that hold tables or are reserved.
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        if (length < 8 || d.length < 9) return null;
        return { type: "image/jpeg", width: d.readUInt16BE(7), height: d.readUInt16BE(5) };
      }
      // Picture data or the end without a size before it.
      if (marker === 0xda || marker === 0xd9 || length < 2) return null;
      at += 2 + length;
    }
  }
  return null;
}

function readWebp(d: Buffer): ImageInfo | null {
  if (d.length < 25 || d.toString("latin1", 0, 4) !== "RIFF" || d.toString("latin1", 8, 12) !== "WEBP") return null;
  const image = (width: number, height: number): ImageInfo => ({ type: "image/webp", width, height });
  const kind = d.toString("latin1", 12, 16);
  if (kind === "VP8L") {
    // Lossless: 14 bits for the width minus one, then 14 bits for the height minus one.
    const bits = d.readUInt32LE(21);
    return d[20] === 0x2f ? image((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1) : null;
  }
  if (d.length < 30) return null;
  if (kind === "VP8 " && d.readUIntBE(23, 3) === 0x9d012a) return image(d.readUInt16LE(26) & 0x3fff, d.readUInt16LE(28) & 0x3fff); // lossy
  if (kind === "VP8X") return image(d.readUIntLE(24, 3) + 1, d.readUIntLE(27, 3) + 1); // with extras, such as transparency
  return null;
}

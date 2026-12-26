interface Size {
  width: number;
  height: number;
}

/** The longest side of a picture after `redraw`. A screenshot stays sharp; a photo is small enough for a phone in a studio. */
const LONGEST = { png: 2560, jpeg: 1920 };
/** Screenshots stay PNG up to this size: letters keep their sharp edges. */
const PNG_LIMIT = 2.5 * 1024 * 1024;
/** A picture of less than this needs no small version. */
const SMALL_ENOUGH = 40 * 1024;

/** The size that fits within `longest`, in the same proportions. A capture of a whole page may be longer, or nobody could read it. */
export function fitWithin({ width, height }: Size, longest: number): Size {
  const [long, short] = [Math.max(width, height), Math.min(width, height)];
  const scale = Math.min(1, 16_000 / long, Math.max(longest / long, 960 / short));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** What a tile shows of a picture: from the top, at most twice as high as wide or the other way round. And how large that has to be. */
export function tileOf({ width, height }: Size): { part: Size; size: Size } {
  const part = { width: Math.min(width, 2 * height), height: Math.min(height, 2 * width) };
  const scale = Math.min(1, 288 / Math.min(part.width, part.height));
  return { part, size: { width: Math.round(part.width * scale), height: Math.round(part.height * scale) } };
}

const EXTENSION: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg" };
/** "IMG_1234.HEIC" becomes "IMG_1234.jpg" when that is what it is now. */
export const renamed = (name: string, type: string) => `${name.replace(/\.[^.]*$/, "") || "image"}.${EXTENSION[type]}`;

/** The browser could not make sense of the file. */
export class UnreadableImage extends Error {}

/** Another way in for formats that only <img> can read, such as photos of an iPhone in Safari. The CSP allows data:, not blob:. */
async function viaElement(file: Blob): Promise<HTMLImageElement> {
  const reader = new FileReader();
  const url = await new Promise<string>((resolve, reject) => {
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
  const img = new Image();
  img.src = url;
  await img.decode();
  return img;
}

/** Draws a picture in another size, or only a part of it: from the top and in the middle. */
function draw(source: CanvasImageSource, from: Size, size: Size, part = from): HTMLCanvasElement {
  const canvas = Object.assign(document.createElement("canvas"), size);
  const pen = canvas.getContext("2d");
  if (!pen) throw new UnreadableImage();
  pen.imageSmoothingQuality = "high";
  pen.drawImage(source, (from.width - part.width) / 2, 0, part.width, part.height, 0, 0, size.width, size.height);
  return canvas;
}

const encode = (canvas: HTMLCanvasElement, type: string, quality?: number) =>
  new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new UnreadableImage())), type, quality));

/** JPEG knows no transparency: what was see-through becomes white instead of black. */
function toJpeg(canvas: HTMLCanvasElement) {
  const pen = canvas.getContext("2d")!;
  pen.globalCompositeOperation = "destination-over";
  pen.fillStyle = "white";
  pen.fillRect(0, 0, canvas.width, canvas.height);
  return encode(canvas, "image/jpeg", 0.8);
}

async function forTile(canvas: HTMLCanvasElement) {
  const { part, size } = tileOf(canvas);
  return toJpeg(draw(canvas, canvas, size, part));
}

/**
 * Draws a picture again, no larger than needed. Only what you see survives, so the place where a photo was taken is
 * gone, and every format the browser can show becomes one that everybody can open. `small` is a small version for the
 * tiles, or null when the picture is small enough itself or when it could not be made: the tiles can do without it.
 */
export async function redraw(file: File): Promise<{ picture: File; small: Blob | null }> {
  const source = await createImageBitmap(file)
    .catch(() => viaElement(file))
    .catch(() => Promise.reject(new UnreadableImage()));
  const size = "naturalWidth" in source ? { width: source.naturalWidth, height: source.naturalHeight } : source;
  if (!size.width || !size.height) throw new UnreadableImage();
  const canvas = draw(source, size, fitWithin(size, file.type === "image/png" ? LONGEST.png : LONGEST.jpeg));
  if ("close" in source) source.close();

  let result = file.type === "image/png" ? await encode(canvas, "image/png") : null;
  if (!result || result.size > PNG_LIMIT) result = await toJpeg(canvas);
  return {
    picture: new File([result], renamed(file.name, result.type), { type: result.type }),
    small: result.size < SMALL_ENOUGH ? null : await forTile(canvas).catch(() => null),
  };
}

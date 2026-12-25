/** The longest side of a picture after `redraw`. Sharp on every screen, and small enough for a phone in a studio. */
const LONGEST_SIDE = 2560;
/** Screenshots stay PNG up to this size: letters keep their sharp edges. */
const PNG_LIMIT = 2.5 * 1024 * 1024;

/** The size that fits within `longest`, in the same proportions. Small pictures stay as they are. */
export function fitWithin(width: number, height: number, longest = LONGEST_SIDE) {
  const scale = Math.min(1, longest / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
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

const encode = (canvas: HTMLCanvasElement, type: string, quality?: number) =>
  new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new UnreadableImage())), type, quality));

/**
 * Draws a picture again, no larger than needed. Only what you see survives, so the place where a photo was taken is
 * gone, and every format the browser can show becomes one that everybody can open.
 */
export async function redraw(file: File): Promise<File> {
  const source = await createImageBitmap(file)
    .catch(() => viaElement(file))
    .catch(() => Promise.reject(new UnreadableImage()));
  const size = "naturalWidth" in source ? { width: source.naturalWidth, height: source.naturalHeight } : source;
  if (!size.width || !size.height) throw new UnreadableImage();
  const canvas = Object.assign(document.createElement("canvas"), fitWithin(size.width, size.height));
  const pen = canvas.getContext("2d");
  if (!pen) throw new UnreadableImage();
  pen.imageSmoothingQuality = "high";
  pen.drawImage(source, 0, 0, canvas.width, canvas.height);
  if ("close" in source) source.close();

  let result = file.type === "image/png" ? await encode(canvas, "image/png") : null;
  if (!result || result.size > PNG_LIMIT) {
    // JPEG knows no transparency: what was see-through becomes white instead of black.
    pen.globalCompositeOperation = "destination-over";
    pen.fillStyle = "white";
    pen.fillRect(0, 0, canvas.width, canvas.height);
    result = await encode(canvas, "image/jpeg", 0.88);
  }
  return new File([result], renamed(file.name, result.type), { type: result.type });
}

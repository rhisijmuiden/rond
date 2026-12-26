import { redraw, upload } from "@rond/ui";
import type { Attachment } from "../contract";
import { smallUrl } from "./Gallery";

/** Makes a picture smaller and sends it, with the small version for the tiles right after it. */
export async function sendPicture(file: File, onProgress: (part: number) => void, signal: AbortSignal): Promise<Attachment> {
  const { picture, small } = await redraw(file);
  const attachment = await upload<Attachment>(`/api/attachments?name=${encodeURIComponent(picture.name)}`, picture, onProgress, signal);
  // Without it everything works as well, so nobody waits long for it or hears that it failed. Safari has no timeout before version 16.
  if (small) await fetch(smallUrl(attachment), { method: "PUT", body: small, signal: AbortSignal.timeout?.(10_000) }).catch(() => undefined);
  signal.throwIfAborted();
  return attachment;
}

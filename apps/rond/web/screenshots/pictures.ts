import { del, type Pictures } from "@rond/ui";
import type { Attachment } from "../contract";
import { pictureUrl } from "./Gallery";
import { sendPicture } from "./sendPicture";

/** How a screenshot gets to the server, and away again. */
export const pictures = {
  send: sendPicture,
  remove: (picture: Pick<Attachment, "id">) => void del(pictureUrl(picture)).catch(() => undefined), // the server throws away what is never sent
} satisfies Pictures<Attachment>;

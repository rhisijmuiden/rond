import { del, type Pictures } from "@rond/ui";
import type { Attachment } from "../contract";
import { pictureUrl } from "./Gallery";
import { sendPicture } from "./sendPicture";

/** How a screenshot gets to the server, and away again. */
export const pictures: Pictures<Attachment> = {
  send: sendPicture,
  remove: (picture) => void del(pictureUrl(picture)).catch(() => undefined), // the server throws away what is never sent
};

// What hangs on a mail: what Rond takes along, and what it names and leaves in the mailbox.
import { MailboxTrouble, type GraphMail, type ListedFile } from "@rond/platform";
import { readImage, type ImageInfo } from "../images.js";
import type { LeftOut } from "../ticket-view.js";
import { cleanPhoto } from "./jpeg.js";

const MB = 1024 * 1024;
/** Always a download, never shown. */
const DOWNLOAD = "pdf docx xlsx pptx odt ods odp doc xls txt csv log rtf zip mp3 wav m4a flac ogg mp4 mov heic".split(" ");
const MOST_FILES = 20;
const MOST_BYTES = 35 * MB;
/** The same as for a screenshot. */
const MOST_PICTURE = 10 * MB;
const MOST_PIXELS = 50_000_000;
/** Graph counts some more than the file itself: 202 and 260 bytes were seen. */
const EXTRA = 64 * 1024;

const FILE = "#microsoft.graph.fileAttachment";
/** Something in OneDrive or SharePoint, that the sender shared instead of sending it along. */
const LINK = "#microsoft.graph.referenceAttachment";
/** Digital signatures, and what Outlook puts in the place of a picture that it did not load. Nobody misses them. */
const RUBBISH = /^(smime\.p7[ms]|signature\.asc|~WRD\d+\.jpg)$/i;
/** A program never gets the words of a mail that is encrypted (Purview, S/MIME). One that is only signed is readable. */
const isLocked = ({ name, contentType }: ListedFile) => /^message(_v\d)?\.rpmsg$/i.test(name ?? "") || (/^smime\.p7m$/i.test(name ?? "") && !/^multipart\/signed\b/i.test(contentType ?? ""));
/** What stands in for a file while Defender looks at it ("Dynamic Delivery"). */
const CHECKING = /\bscan(?:ning)?\b.{0,40}\bin progress\b|^scan message\b|attachments are being scanned/i;

export interface FileOfMail {
  name: string;
  type: ImageInfo["type"] | "file";
  width: number;
  height: number;
  data: Buffer;
}
export interface Along {
  taken: (FileOfMail & { small: boolean })[];
  left: LeftOut[];
  /** Nobody but the reader himself can open this mail. */
  locked: boolean;
}

/** Only words on the screen and in one header: on the disk a file is called after its random id. First clean, then look at the ending. */
export function cleanName(given: string | null | undefined) {
  const name = (given ?? "")
    .slice(0, 1000)
    .split(/[\\/]/)
    .at(-1)!
    .normalize("NFC")
    .replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Zl}\p{Zp}]/gu, "")
    .replace(/[<>:"|?*]/g, "_")
    .replace(/^[\s.]+/, "")
    .replace(/[\s.]+$/, "");
  const [, base = "", ending = ""] = /^(.*?)(?:\.([^.\s]{1,10}))?$/su.exec(name) ?? [];
  return { name: ([...base].slice(0, 80).join("") || "attachment") + (ending && `.${ending.toLowerCase()}`), ending: ending.toLowerCase() };
}

/** Kind and real size of a picture. A GIF is only looked at to see whether it is a logo: the page does not show it. */
const look = (data: Buffer) =>
  data.length >= 10 && data.toString("latin1", 0, 4) === "GIF8"
    ? { type: "image/gif" as const, width: data.readUInt16LE(6), height: data.readUInt16LE(8) }
    : readImage((at, length) => data.subarray(at, at + length));
/** A logo, a line or the icon of a telephone. By its real size, never by its bytes or its name. */
const isSmall = ({ width, height }: { width: number; height: number }) => Math.min(width, height) < 32 || width * height < 20_000;

/** A picture that Rond shows, a logo that nobody has to see (null), or why it stays out. */
function picture(name: string, data: Buffer): Along["taken"][number] | LeftOut["why"] | null {
  const seen = look(data);
  if (!seen?.width || !seen.height) return "kind";
  if (seen.width * seen.height > MOST_PIXELS) return "size";
  const small = isSmall(seen);
  if (seen.type === "image/gif") return small ? null : "kind";
  if (seen.type !== "image/jpeg") return { ...seen, name, data, small };
  // A photo of a phone holds the place where it was taken. And it can lie on its side: people see it turned.
  const photo = cleanPhoto(data);
  if (!photo) return "kind";
  const [width, height] = photo.turn >= 5 ? [seen.height, seen.width] : [seen.width, seen.height];
  return { type: seen.type, width, height, name, data: photo.data, small };
}

/** `last`: the last attempt. A file that still does not come is named then, and nobody waits for it any longer. */
export async function bring(graph: Pick<GraphMail, "files" | "file">, mailbox: string, id: string, last: boolean): Promise<Along> {
  const along: Along = { taken: [], left: [], locked: false };
  /** Not when Microsoft keeps Rond out: that is not the fault of this file. */
  const orLater = (err: unknown) => {
    if (!last || (err instanceof MailboxTrouble && !err.counts)) throw err;
  };
  let list: ListedFile[] = [];
  let room = MOST_BYTES;
  try {
    list = await graph.files(mailbox, id);
  } catch (err) {
    orLater(err);
    along.left.push({ name: "", why: "failed" }); // whether there was anything at all, nobody knows
  }
  const lock = list.find(isLocked);
  if (lock) return { taken: [], left: [{ name: cleanName(lock.name).name, why: "kind" }], locked: true };

  for (const one of list) {
    if (RUBBISH.test(one.name ?? "")) continue;
    const { name, ending } = cleanName(one.name);
    const leave = (why: LeftOut["why"]) => along.left.push({ name, why });
    const isFile = DOWNLOAD.includes(ending);
    const isPicture = !isFile && (/^image\//i.test(one.contentType ?? "") || /^(png|jpe?g|webp|gif)$/.test(ending));
    const most = isPicture ? Math.min(room, MOST_PICTURE) : room;
    if (CHECKING.test(one.name ?? "")) {
      orLater(new Error("Defender is still looking at a file"));
      leave("failed");
    } else if (one["@odata.type"] === LINK) leave("link");
    else if (one["@odata.type"] !== FILE || (!isFile && !isPicture)) leave("kind"); // also a mail or an appointment
    else if (along.taken.filter((file) => !file.small).length >= MOST_FILES) leave("count");
    else if ((one.size ?? 0) - EXTRA > most) leave("size");
    else {
      let data: Buffer | null;
      try {
        data = await graph.file(mailbox, id, one.id, most);
        if (data?.length === 0 && (one.size ?? 0) > 1000) throw new Error("Microsoft gave an empty file");
      } catch (err) {
        orLater(err);
        leave("failed");
        continue;
      }
      room -= data?.length ?? 0;
      const file = !data ? "size" : isFile ? { name, type: "file" as const, width: 0, height: 0, data, small: false } : picture(name, data);
      if (typeof file === "string") leave(file);
      else if (file) along.taken.push(file);
    }
  }
  return along;
}

/** How many things somebody sent. A logo is not one of them. */
export const howMany = ({ taken, left }: Along) => taken.filter((file) => !file.small).length + left.filter((file) => file.name).length;

/** Without the logos, unless there is nothing else in the mail: then the small picture is what somebody wants to show. */
export function chosen(along: Along, text: string) {
  const all = !text && !howMany(along);
  const taken = along.taken.filter((file) => all || !file.small);
  return { taken, left: along.left, small: along.taken.length - taken.length };
}

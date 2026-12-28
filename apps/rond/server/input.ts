import { HttpError } from "@rond/platform";
import * as z from "zod";
import { safeHref } from "../shared/handbook/format.js";

/** What someone wrote, with its line breaks. Other control characters go, and so do those that turn the reading direction. */
export const clean = (text: string) =>
  text
    .replace(/\r\n?/g, "\n")
    .replace(/[^\P{Cc}\n\t]|\p{Bidi_Control}/gu, "")
    .trim();
const written = z.string().transform(clean);
export const text = written.pipe(z.string().min(1).max(5000));
/** An empty text counts as none. */
export const optionalText = written.pipe(z.string().max(5000)).optional();

/** An address on the web as a browser reads it, so that the same address is always the same text. */
export function webAddress(given: string): string {
  const url = safeHref(given);
  if (!url || !/^https?:/.test(url)) throw new HttpError(400, "address_invalid");
  return url;
}

export const rowId = z.number().int().positive();
/** With a limit, or a list of a million wrong numbers would need all memory for what is wrong with each of them. */
export const rowIds = z.array(rowId).max(200);

import * as z from "zod";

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

export const rowId = z.number().int().positive();
/** With a limit, or a list of a million wrong numbers would need all memory for what is wrong with each of them. */
export const rowIds = z.array(rowId).max(200);

import * as z from "zod";

/** One line of text. Line breaks, tabs and other control characters become a space. */
export const line = (min: number, max: number) =>
  z
    .string()
    .transform((v) => v.replace(/[\s\p{Cc}]+/gu, " ").trim())
    .pipe(z.string().min(min).max(max));

/** What someone wrote, with its line breaks and without other control characters. */
const written = z.string().transform((v) =>
  v
    .replace(/\r\n?/g, "\n")
    .replace(/[^\P{Cc}\n\t]/gu, "")
    .trim(),
);
export const text = written.pipe(z.string().min(1).max(5000));
/** An empty text counts as none. */
export const optionalText = written.pipe(z.string().max(5000)).optional();

export const rowId = z.number().int().positive();

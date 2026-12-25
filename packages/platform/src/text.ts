import * as z from "zod";

/**
 * Line breaks, tabs and other control characters become one space, so a name or title is never a line of its own in a
 * mail. Characters that turn the reading direction go: with those an address can look like one of ours.
 */
export const oneLine = (text: string) => text.replace(/\p{Bidi_Control}/gu, "").replace(/[\s\p{Cc}]+/gu, " ").trim();

/** The same for what comes in, with how long it can be. */
export const line = (min: number, max: number) => z.string().transform(oneLine).pipe(z.string().min(min).max(max));

import { UnreadableImage, del, redraw, upload, useErrorText } from "@rond/ui";
import { useEffect, useReducer, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Attachment } from "../contract";
import { pictureUrl } from "./Gallery";

export const MAX_SCREENSHOTS = 6;
/** Not every system knows what kind of file an iPhone photo is. */
export const isImage = (file: File) => file.type.startsWith("image/") || /\.hei[cf]$/i.test(file.name);

/** A picture that is not on the server yet. */
export interface Upload {
  key: number;
  file: File;
  /** How much of it has arrived, 0 to 1. */
  part: number;
  error?: string;
  stop: AbortController;
}

/**
 * Sends pictures to the server, one after the other: that keeps them in order and does not ask too much of a phone.
 * What has arrived is in `saved`, which the form keeps with the rest of what was typed.
 */
export function useUploads(saved: Attachment[], onSaved: (saved: Attachment[]) => void) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const [problem, setProblem] = useState<string | null>(null);
  // An upload outlives the moment it was started in, so the lists live outside of the render.
  const arrived = useRef(saved);
  arrived.current = saved;
  const pending = useRef<Upload[]>([]);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const lastKey = useRef(0);
  const [, draw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => () => pending.current.forEach((u) => u.stop.abort()), []);

  const setPending = (list: Upload[]) => {
    pending.current = list;
    draw();
  };
  const patch = (key: number, values: Partial<Upload>) => setPending(pending.current.map((u) => (u.key === key ? { ...u, ...values } : u)));
  const drop = (key: number) => setPending(pending.current.filter((u) => u.key !== key));
  const keep = (list: Attachment[]) => {
    arrived.current = list;
    onSaved(list);
  };

  const send = async ({ key, file, stop }: Upload) => {
    if (stop.signal.aborted) return;
    try {
      const picture = await redraw(file);
      const attachment = await upload<Attachment>(`/api/attachments?name=${encodeURIComponent(picture.name)}`, picture, (part) => patch(key, { part }), stop.signal);
      keep([...arrived.current, attachment]);
      drop(key);
    } catch (e) {
      if (!stop.signal.aborted) patch(key, { error: e instanceof UnreadableImage ? t("screenshots.unreadable") : errorText(e) });
    }
  };
  const start = (item: Upload) => {
    queue.current = queue.current.then(() => send(item));
  };

  const add = (files: File[]) => {
    const images = files.filter(isImage);
    const room = Math.max(0, MAX_SCREENSHOTS - arrived.current.length - pending.current.length);
    setProblem(images.length < files.length ? t("screenshots.onlyImages") : images.length > room ? t("screenshots.tooMany", { max: MAX_SCREENSHOTS }) : null);
    const items = images.slice(0, room).map((file): Upload => ({ key: ++lastKey.current, file, part: 0, stop: new AbortController() }));
    setPending([...pending.current, ...items]);
    items.forEach(start);
  };
  const retry = (item: Upload) => {
    patch(item.key, { part: 0, error: undefined });
    start(item);
  };
  const cancel = (item: Upload) => {
    item.stop.abort();
    setProblem(null);
    drop(item.key);
  };
  const remove = (attachment: Attachment) => {
    setProblem(null);
    keep(arrived.current.filter((a) => a.id !== attachment.id));
    del(pictureUrl(attachment)).catch(() => undefined); // the server throws away what is never sent
  };
  /** Waits until nothing is on its way any more. Gives what has arrived, or null when one of them failed. */
  const settled = async (): Promise<Attachment[] | null> => {
    for (let last: unknown; last !== queue.current; ) {
      last = queue.current;
      await last;
    }
    return pending.current.length > 0 ? null : arrived.current;
  };
  return { saved, pending: pending.current, problem, add, retry, cancel, remove, settled };
}
export type Uploads = ReturnType<typeof useUploads>;

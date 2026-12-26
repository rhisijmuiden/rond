import type { Node } from "@tiptap/pm/model";
import type { EditorState, Transaction } from "@tiptap/pm/state";

/** What the server knows about a picture that came in. */
export interface Sent {
  id: string;
  width: number;
  height: number;
}
export interface Upload {
  file: File;
  sent?: Sent;
  error?: unknown;
}

/** The pictures in a text that are not in yet. One that somebody copied is there twice. */
export function waitingIn(doc: Node) {
  const found: { key: string; at: number }[] = [];
  doc.descendants((node, at) => void (node.attrs.waiting && found.push({ key: node.attrs.waiting, at })));
  return found;
}

/**
 * The pictures of one text on their way. The text itself says which ones: a picture that somebody takes out does not go,
 * and with "undo" it goes after all. One after the other, because only so many may be in nothing yet.
 */
export function makeUploads(send: (file: File) => Promise<Sent>, textNow: () => EditorState, onArrived: () => void) {
  const all = new Map<string, Upload>();
  let isBusy = false;
  const uploads = {
    get: (key: string) => all.get(key),
    add(file: File) {
      const key = Math.random().toString(36).slice(2);
      all.set(key, { file });
      return key;
    },
    /** Sends the first one that did not go yet. */
    async next() {
      const upload = waitingIn(textNow().doc)
        .map(({ key }) => all.get(key))
        .find((one) => one && !one.sent && !one.error);
      if (!upload || isBusy) return;
      isBusy = true;
      try {
        upload.sent = await send(upload.file);
      } catch (err) {
        upload.error = err;
      }
      isBusy = false;
      onArrived();
      void uploads.next();
    },
    retry(key: string) {
      delete all.get(key)!.error;
      void uploads.next();
    },
    /** Puts the ones that came in on their place. Not as a step for "undo": that would take the picture out again. */
    fill({ doc, tr }: EditorState): Transaction | null {
      for (const { key, at } of waitingIn(doc)) {
        const sent = all.get(key)?.sent;
        if (sent) for (const [name, value] of Object.entries({ id: sent.id, width: sent.width, height: sent.height, waiting: null })) tr.setNodeAttribute(at, name, value);
      }
      return tr.docChanged ? tr.setMeta("addToHistory", false) : null;
    },
  };
  return uploads;
}
export type Uploads = ReturnType<typeof makeUploads>;

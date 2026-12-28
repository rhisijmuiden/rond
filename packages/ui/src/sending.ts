import { ApiError, isChanging } from "./api.ts";
import { readDraft, writeDraft } from "./drafts.ts";
import { watched } from "./watched.ts";

/**
 * Forms with pictures, and what is on its way from them. This lives outside of the page: with bad reception a picture
 * takes its time, and whoever walks on to another page must not lose it, nor the message that it belongs to.
 */

export const MAX_PICTURES = 6;
/** Not every system knows what kind of file an iPhone photo is. */
export const isImage = (file: File) => file.type.startsWith("image/") || /\.hei[cf]$/i.test(file.name);

export interface Draft {
  /** The pictures that have arrived. */
  attachments: { id: string }[];
}
type Picture<D extends Draft> = D["attachments"][number];
/** How a picture gets to the server, and away again. */
export interface Pictures<P> {
  send: (file: File, onProgress: (part: number) => void, signal: AbortSignal) => Promise<P>;
  remove: (picture: P) => void;
}
/** A picture that is still on its way, or that did not make it. */
export interface Upload {
  key: number;
  file: File;
  /** How much of it has arrived, 0 to 1. */
  part: number;
  error?: unknown;
  stop: AbortController;
}

export interface State<D, S> {
  draft: D;
  uploads: Upload[];
  /** Something to say about the files that were just added. */
  remark: "onlyImages" | "tooMany" | "gif" | null;
  /** "pictures": Send was pressed, but nothing has left yet because a picture is still on its way. "message": the message itself is. */
  phase: "pictures" | "message" | null;
  /** Why it was not sent. The error itself and not its text: somebody can switch language. */
  error: unknown;
  /** It was not sent because something changed while it waited for a picture. */
  calledOff: boolean;
  /** What the server answered, until the form is left. */
  sent: S | null;
}

/** For somebody who walked on: which ticket it is about, and the page with the form. */
interface About {
  title: string;
  page: string;
  /** What to say when it was not sent, and what the link to the page says. Without this it is a message. */
  failed?: { text: string; link: string };
}
export interface Message<S> extends About {
  post: (attachmentIds: string[]) => Promise<S>;
  /** What has to follow on the page. */
  onSent: (answer: S) => void;
  /** What to tell somebody who walked on when it was sent. */
  outcome: (answer: S) => Pick<Outcome, "text" | "to" | "link">;
}

/** How it ended, for somebody who was on another page by then. The texts are i18n keys. */
export interface Outcome {
  form: string;
  title: string;
  text: string;
  error?: unknown;
  /** A page to go to, and what the link says. */
  to?: string;
  link?: string;
}

export const outcomes = watched<Outcome[]>([]);
export const dismiss = (which: (outcome: Outcome) => boolean) => outcomes.set(outcomes.get().filter((o) => !which(o)));
export const tell = (...news: Outcome[]) => outcomes.set([...outcomes.get(), ...news]);
const notSent = (form: string, { title, page, failed = { text: "sending.failed", link: "sending.back" } }: About, error: unknown): Outcome => ({ form, title, error, to: page, ...failed });

/** The next page can already be loading when the form says how it ended. Then it is gone before anyone has read it. */
const TIME_TO_READ = 2_000;
/** Kept with the drafts: what Send was pressed for, until it was sent or changed. */
const UNSENT = "unsent";
/** Held as long as a message is on its way, so that other tabs can tell. */
const LOCK = "rond.sending";

/** What gets lost when this page goes now, to tell somebody when they are back. Without `about`: nothing any more. */
export const keepUnsent = (userId: number, form: string, about?: About) => writeDraft(userId, UNSENT, { ...readDraft(userId, UNSENT, {}), [form]: about }, {});

type Form<D extends Draft, S> = ReturnType<typeof newForm<D, S>>;
const forms = new Map<string, Pick<Form<Draft, unknown>, "get" | "isBusy" | "uncover" | "stop">>();

/** How many dialogs are open. Nobody can read what a form behind one says. */
let covers = 0;
/** A dialog opens. Gives what to call when it closes. */
export function cover() {
  covers++;
  return () => {
    if (--covers === 0) for (const form of forms.values()) form.uncover();
  };
}

function newForm<D extends Draft, S>(name: string, userId: number, key: string, empty: D, pictures: Pictures<Picture<D>>) {
  const nothing = { uploads: [], remark: null, phase: null, error: null, calledOff: false, sent: null };
  const interrupted = outcomes.get().find((o) => o.form === name); // by a page that is gone
  const { get, set, watch } = watched<State<D, S>>({ ...nothing, draft: readDraft(userId, key, empty), error: interrupted?.error ?? null });
  let queue: Promise<unknown> = Promise.resolve();
  let lastKey = 0;
  /** How often it is on the page: a dialog can show the same form as the page behind it. */
  let shown = 0;
  /** Goes up when the sending is called off or stopped: whatever comes in after that changes nothing. */
  let attempt = 0;
  /** What the form itself said last, and since when it can be read. */
  let said: { news: Outcome; at: number } | null = null;

  const update = (values: Partial<State<D, S>>) => {
    set({ ...get(), ...values });
    if (values.draft) writeDraft(userId, key, values.draft, empty);
  };
  /** The form itself says it when it is on the page. Otherwise a line does. */
  const say = (news: Outcome) => {
    if (shown) said = { news, at: covers ? Infinity : Date.now() };
    else tell(news);
  };
  const updateUpload = (key: number, values: Partial<Upload>) => update({ uploads: get().uploads.map((u) => (u.key === key ? { ...u, ...values } : u)) });

  /** Goes before every change. A message that is on its way stays as it is; one that waits for a picture does not go any more. */
  const mayChange = () => {
    if (get().phase === "message") return false;
    keepUnsent(userId, name);
    if (get().phase === "pictures") {
      attempt++;
      update({ phase: null, calledOff: true });
    }
    return true;
  };

  const deliver = async ({ key, file, stop }: Upload) => {
    if (stop.signal.aborted) return;
    try {
      const picture = await pictures.send(file, (part) => updateUpload(key, { part }), stop.signal);
      if (stop.signal.aborted) return;
      const { draft, uploads } = get();
      update({ draft: { ...draft, attachments: [...draft.attachments, picture] }, uploads: uploads.filter((u) => u.key !== key) });
    } catch (error) {
      if (!stop.signal.aborted) updateUpload(key, { error });
    }
  };
  /** One after the other: that keeps them in order and does not ask too much of a phone. */
  const start = (upload: Upload) => void (queue = queue.then(() => deliver(upload)));
  const retry = (upload: Upload) => {
    update({ error: null });
    updateUpload(upload.key, { part: 0, error: undefined });
    start(upload);
  };

  const sendMessage = async ({ post, onSent, outcome, ...about }: Message<S>) => {
    if (get().phase) return;
    dismiss((o) => o.form === name); // that was about the one before
    said = null;
    const mine = ++attempt;
    keepUnsent(userId, name, about);
    update({ ...nothing, uploads: get().uploads, phase: "pictures" });
    get()
      .uploads.filter((u) => u.error)
      .forEach(retry);
    let answer: S;
    try {
      for (let last: unknown; last !== queue; ) {
        last = queue;
        await last;
      }
      if (mine !== attempt) return;
      if (get().uploads.length > 0) throw new ApiError(0, "picture_failed", "picture_failed");
      update({ phase: "message" });
      answer = await post(get().draft.attachments.map((a) => a.id));
    } catch (error) {
      if (mine !== attempt) return;
      update({ phase: null, error });
      return say(notSent(name, about, error));
    }
    if (mine !== attempt) return;
    keepUnsent(userId, name);
    update({ ...nothing, draft: empty, sent: shown ? answer : null });
    say({ form: name, title: about.title, ...outcome(answer) });
    onSent(answer);
  };

  return {
    get,
    watch,
    /** It is on the page, so it tells everything itself. Gives what to call when it goes. */
    show() {
      shown++;
      const line = outcomes.get().find((o) => o.form === name && o.error);
      if (line) said = { news: line, at: 0 }; // the line was there to read
      dismiss((o) => o === line);
      return () => {
        if (--shown > 0) return;
        update({ sent: null, remark: null });
        if (said && Date.now() - said.at < TIME_TO_READ) tell(said.news);
        said = null;
      };
    },
    change(values: Partial<D>) {
      const draft = { ...get().draft, ...values };
      if (JSON.stringify(draft) !== JSON.stringify(get().draft) && mayChange()) update({ draft });
    },
    /** Somebody opens the camera or the file picker. What waits for a picture must not leave before they are back with one more. */
    willAdd() {
      if (get().phase === "pictures") mayChange();
    },
    add(files: File[]) {
      const { draft, uploads, phase } = get();
      if (phase === "message") return;
      const images = files.filter(isImage);
      const room = Math.max(0, MAX_PICTURES - draft.attachments.length - uploads.length);
      const added = images.slice(0, room).map((file): Upload => ({ key: ++lastKey, file, part: 0, stop: new AbortController() }));
      if (added.length > 0) mayChange();
      const moving = added.some(({ file }) => file.type === "image/gif");
      update({ uploads: [...uploads, ...added], remark: images.length < files.length ? "onlyImages" : images.length > room ? "tooMany" : moving ? "gif" : null });
      added.forEach(start);
    },
    retry,
    cancel({ key, stop }: Upload) {
      if (!mayChange()) return;
      stop.abort();
      update({ uploads: get().uploads.filter((u) => u.key !== key), remark: null, error: null });
    },
    remove(picture: Picture<D>) {
      if (!mayChange()) return;
      const { draft } = get();
      update({ draft: { ...draft, attachments: draft.attachments.filter((a) => a.id !== picture.id) }, remark: null, error: null });
      pictures.remove(picture);
    },
    /** Somebody closes the dialog that it is in: it does not go any more, and why it did not go has been read. */
    callOff() {
      if (!mayChange()) return;
      said = null;
      update({ calledOff: false, error: null });
    },
    /** Goes on, wherever the person goes meanwhile. */
    send(message: Message<S>) {
      const work = sendMessage(message);
      void navigator.locks?.request(LOCK, { mode: "shared" }, () => work);
      return work;
    },
    /** Not once somebody has walked on and comes back. */
    isNews: () => !!said,
    /** The answer has been seen. */
    seen() {
      said = null;
      update({ sent: null });
    },
    /** Nothing lies over it any more. */
    uncover() {
      if (said?.at === Infinity) said.at = Date.now();
    },
    isBusy: () => !!get().phase || get().uploads.some((u) => !u.error),
    stop() {
      attempt++;
      said = null;
      for (const { stop } of get().uploads) stop.abort();
    },
  };
}

/** The form with this name, for this person. `useSending` is the way to do this in a component. */
export function formOf<D extends Draft, S>(userId: number, key: string, empty: D, pictures: Pictures<Picture<D>>): Form<D, S> {
  const name = `${userId}.${key}`;
  let form = forms.get(name) as Form<D, S> | undefined;
  if (!form) forms.set(name, (form = newForm<D, S>(name, userId, key, empty, pictures)));
  return form;
}

/** What was changed on a settings page and not saved yet, by address. Not in the storage of the browser: a password can be in it. */
export const unsaved = new Map<string, object>();

/** Changes that show as done already, while the server has not said so yet. */
const unconfirmed = new Set<Promise<unknown>>();
export function untilConfirmed(work: Promise<unknown>) {
  const done = () => void unconfirmed.delete(work);
  unconfirmed.add(work);
  work.then(done, done);
}

/** Whether something gets lost when the page goes now. */
export const losesSomething = () => unsaved.size > 0 || unconfirmed.size > 0 || [...forms.values()].some((form) => form.isBusy());
/** Whether somebody misses something when the page loads itself again: also a picture that did not arrive, and a line that says how something ended. */
export const holdsSomething = () => losesSomething() || isChanging() || outcomes.get().length > 0 || [...forms.values()].some((form) => form.get().uploads.length > 0);

/** Whether a message is on its way, here or in another tab, or a change here, or what somebody writes in the handbook. Without https there are no locks, and only this one counts. */
export async function isMessageOut() {
  const { held } = (await navigator.locks?.query().catch(() => undefined)) ?? {};
  return unconfirmed.size > 0 || [...forms.values()].some((form) => form.get().phase) || !!held?.some(({ name }) => name === LOCK) || [...unsaved.keys()].some((key) => key.startsWith("handbook."));
}

/** For somebody who is back: their session ended while they were sending, or a phone threw the page away. */
export function tellInterrupted(userId: number) {
  const error = new ApiError(0, "interrupted", "interrupted");
  tell(...Object.entries(readDraft<Record<string, About>>(userId, UNSENT, {})).map(([form, about]) => notSent(form, about, error)));
  writeDraft(userId, UNSENT, {}, {});
}

/** For when somebody else sits down behind this screen. What was typed in a message is in the drafts. */
export function stopSending() {
  unsaved.clear();
  unconfirmed.clear();
  for (const form of forms.values()) form.stop();
  forms.clear();
  outcomes.set([]);
}

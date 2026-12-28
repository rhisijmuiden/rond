import { ApiError, del, dismiss, get, post, put, readDraft, refreshLive, session, tell, unsaved, watched, writeDraft } from "@rond/ui";
import type { Article, Draft, Handbook, Missing, Written } from "../../shared/handbook/contract";
import { readDoc } from "../../shared/handbook/format";
import { imagesOf, tidy } from "../../shared/handbook/text";
import { HANDBOOK, articleUrl, showArticle } from "./actions";

/**
 * What somebody writes, and how that gets to the server. This lives outside of the page, like sending.ts: whoever walks on
 * to another page, or has bad reception, must not lose anything.
 */

const DRAFTS = `${HANDBOOK}/drafts`;
/** After the last key. */
const QUIET = 2_000;
/** Without an answer it tries again after this long, and the last one over and over. */
const AGAIN = [5_000, 10_000, 20_000, 30_000];

const WRITTEN = ["kind", "title", "alsoCalled", "doc"] as const;
const FIELDS = ["baseVersionId", "categoryId", ...WRITTEN] as const;
/** Everything that somebody can change in a draft. */
export type Text = Pick<Draft, (typeof FIELDS)[number]>;

/** All that this page knows. The copy in the browser is this as well, so nothing is missing when the page loads again. */
interface Copy {
  /** The draft on the server. null: not there yet, or not any more. */
  id: number | null;
  articleId: number | null;
  savedAt: string | null;
  /** What stands on the screen, and since when. */
  text: Text;
  changedAt: string;
  /** What the server has. null: nothing. */
  server: Text | null;
  /** What went there last, as long as there is no answer. */
  sent: Text | null;
}

export interface State {
  copy: Copy;
  /** "resumed": it was there already. "waiting": the server does not answer. "refused": it does not take this, see `error`. */
  status: "begun" | "resumed" | "saving" | "waiting" | "saved" | "refused";
  /** Goes up when another text comes on the screen: then the editor begins again. */
  round: number;
  /** Why it was not saved or published. */
  error: unknown;
  /** What the same person wrote on another screen meanwhile: they have to choose. */
  other: Draft | null;
  /** The article was deleted. Publishing makes a new one. */
  gone: boolean;
  publishing: boolean;
  /** It is out, or it was out already. */
  published: Article | null;
}

const NOTHING = {};
const pick = <T extends object, K extends keyof T>(from: T, keys: readonly K[]) => Object.fromEntries(keys.map((key) => [key, from[key]])) as Pick<T, K>;
const changes = (to: Text, from: Text | null) => pick(to, FIELDS.filter((key) => !from || JSON.stringify(to[key]) !== JSON.stringify(from[key])));
const isNotFound = (error: unknown) => error instanceof ApiError && error.status === 404;
/** Nobody answered, or the session just ended. The same again can work later. */
const isPassing = (error: unknown) => !(error instanceof ApiError) || error.status === 401 || error.status >= 500;

/** To begin with the newest version of an article. Without a category it stays where it is. */
export const startOf = (article: Article): Text => ({ ...pick(article, WRITTEN), categoryId: null, baseVersionId: article.version.id });

const line = (text: string) => text.replace(/\s+/g, " ").trim();
const plain = ({ kind, title, alsoCalled, doc }: Written) => JSON.stringify([kind, line(title), line(alsoCalled), tidy(readDoc(doc))]);
/** Whether it says the same. What the server leaves out does not count: spaces at the end, and in a version empty lines too. */
function isSame(a: Written, b: Written) {
  try {
    return plain(a) === plain(b);
  } catch {
    return false; // something in it is not allowed, so it is on no server
  }
}

export type Writing = ReturnType<typeof newWriting>;
/** What is not on the server yet, also of pages that somebody left. */
const saveAll = () => unsaved.forEach((writing, key) => key.startsWith("handbook.") && void (writing as Writing).save());
document.addEventListener("visibilitychange", () => document.hidden && saveAll());
window.addEventListener("online", saveAll);

const NEW = "handbook.new";
/** The last new article that got a number. Somebody can walk on before that, and come back to the page as it was opened. */
let latest: { start: Text; id: number } | null = null;

function newWriting(userId: number, place: string, copy: Copy, start: Text | null, status: State["status"]) {
  let key = place;
  const isOfArticle = /^handbook\.\d+$/.test(place);
  /** What it began with, to know that nothing was changed after all. */
  let base = start;
  const nothing = { round: 0, error: null, other: null, publishing: false, published: null };
  const { get: now, set, watch } = watched<State>({ ...nothing, copy, status, gone: isOfArticle && copy.articleId === null });
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running: Promise<void> | null = null;
  /** Ends the waiting for the next attempt. */
  let wake = () => {};
  let shown = 0;
  /** Published or thrown away. */
  let over = false;

  const update = (values: Partial<State>) => set({ ...now(), ...values });
  /** Goes before everything else: a phone can throw the page away at any moment. */
  const keep = (values: Partial<Copy>, more?: Partial<State>) => {
    update({ ...more, copy: { ...now().copy, ...values } });
    unsaved.set(key, me);
    writeDraft(userId, key, isLeft() ? now().copy : NOTHING, NOTHING);
  };
  const forget = () => {
    clearTimeout(timer);
    unsaved.delete(key);
    writeDraft(userId, key, NOTHING, NOTHING);
  };
  /** Not any more after signing out: that empties `unsaved`. */
  const goesOn = () => unsaved.get(key) === me;
  const isLeft = () => Object.keys(changes(now().copy.text, now().copy.server)).length > 0;
  const isStuck = () => !!now().other || now().status === "refused";
  const isUntouched = () => {
    const { text } = now().copy;
    return !!base && text.categoryId === base.categoryId && isSame(text, base);
  };

  /** For somebody who walked on. */
  const say = (text: string, to: string, link: string, error?: unknown) => tell({ form: key, title: now().copy.text.title, text, to, link, error });
  const sayStuck = (publishing = false) => {
    const [, of, id] = key.split(".");
    const page = isOfArticle ? `/handbook/${of}/edit` : id ? `/handbook/new?draft=${id}` : "/handbook/new";
    say(publishing ? "handbook.write.notOut" : "handbook.write.notSaved", page, "handbook.write.back", now().error);
  };
  /** From here on it waits for this person: for a change, or for a choice when there is `other`. */
  const stop = (error: unknown, other: Draft | null = null) => {
    const { publishing } = now();
    keep({ sent: null, ...(other && { server: null }) }, { publishing: false, error, other });
    update({ status: isLeft() ? "refused" : "saved" });
    if (!shown) sayStuck(publishing);
  };

  /** Until there is an answer. It is the same call every time: only then the server knows it again when just the answer got lost. */
  const insist = async <T>(call: () => Promise<T>): Promise<T> => {
    for (let i = 0; goesOn(); i++) {
      const outcome = await call().then((answer) => ({ answer }), (error: unknown) => ({ error }));
      if (!goesOn()) break;
      if ("answer" in outcome) return outcome.answer;
      if (!isPassing(outcome.error)) throw outcome.error;
      update({ status: "waiting" });
      await new Promise<void>((done) => {
        wake = done;
        setTimeout(done, AGAIN[Math.min(i, AGAIN.length - 1)]);
      });
    }
    throw new Error("Stopped");
  };

  const arrived = ({ id, savedAt }: Pick<Draft, "id" | "savedAt">) => {
    const { text, sent } = now().copy;
    if (key === NEW && base) latest = { start: base, id };
    if (!isOfArticle) {
      forget();
      key = `handbook.draft.${id}`;
    }
    keep({ id, savedAt, server: sent ?? text, sent: null }, { status: "saving" });
  };
  /** The draft as it is on the server. When that is what went there last, only the answer got lost. */
  const meet = (draft: Draft) => {
    const { text, sent } = now().copy;
    if (isSame(draft, sent ?? text)) arrived(draft);
    else stop(new ApiError(409, "draft_changed", "draft_changed"), draft);
  };

  const store = async () => {
    const { id, articleId, savedAt, server, text } = now().copy;
    const sent = now().copy.sent ?? text;
    keep({ sent });
    if (id !== null) return arrived({ id, ...(await insist(() => put<Pick<Draft, "savedAt">>(`${DRAFTS}/${id}`, { savedAt, ...changes(sent, server) }))) });
    meet(await insist(() => post<Draft>(DRAFTS, { articleId, ...sent })));
    void refreshLive(HANDBOOK);
  };

  const isOut = (article: Article) => {
    over = true;
    forget();
    void showArticle(article);
    update({ publishing: false, published: article });
    if (!shown) say("handbook.write.isOut", `/handbook/${article.id}`, "handbook.write.view");
  };
  const loseArticle = () => {
    const { copy } = now();
    update({ gone: true, copy: { ...copy, articleId: null, text: { ...copy.text, baseVersionId: null }, sent: null } });
  };

  /** Whether this page knows what to do about a refusal. */
  const solve = async (error: unknown): Promise<boolean> => {
    const { id, articleId, text } = now().copy;
    if (error instanceof ApiError && error.code === "draft_changed") {
      meet(await insist(() => get<Draft>(`${DRAFTS}/${id}`)));
      return true;
    }
    if (!isNotFound(error)) return false;
    if (id === null) {
      if (articleId !== null) loseArticle();
      return articleId !== null;
    }
    // The draft is gone: published or thrown away on another screen, or a backup was restored.
    const number = articleId ?? (await insist(() => get<Handbook>(HANDBOOK))).articles.find(({ title }) => title === line(text.title))?.id;
    const article = number === undefined ? null : await insist(() => get<Article | Missing>(articleUrl(number))).catch((e: unknown) => (isNotFound(e) ? null : Promise.reject(e)));
    if (article && "version" in article && isSame(article, now().copy.text)) isOut(article);
    // When it was a new article, this is a change of what came out there: two of them help nobody.
    else keep({ id: null, articleId: article?.id ?? articleId, savedAt: null, server: null, sent: null });
    return true;
  };

  const work = async () => {
    const canGo = () => goesOn() && !isStuck();
    while (canGo() && (isLeft() || now().publishing)) {
      try {
        const { id, savedAt } = now().copy;
        if (isLeft() || id === null) await store();
        else isOut(await insist(() => post<Article>(`${DRAFTS}/${id}/publish`, { savedAt })));
      } catch (refusal) {
        const error = await solve(refusal).then((solved) => (solved ? null : refusal), (e: unknown) => e);
        if (!error || !goesOn()) continue;
        stop(error);
        // Somebody published it, or deleted it: then it has no category any more.
        if (error instanceof ApiError && ["article_changed", "category_unknown"].includes(error.code)) void refreshLive(HANDBOOK);
      }
    }
    if (!canGo()) return;
    forget();
    update({ status: "saved" });
    if (!shown) void refreshLive(HANDBOOK);
  };
  /** One call at a time: what is typed meanwhile goes with the next. */
  const run = () => (running ??= work().finally(() => (running = null)));

  const change = (values: Partial<Text>) => {
    const { copy, status } = now();
    const text = { ...copy.text, ...values };
    if (over || Object.keys(changes(text, copy.text)).length === 0) return;
    const before = new Set(imagesOf(copy.text.doc).map((image) => image.id));
    keep({ text, changedAt: new Date().toISOString() }, { error: null, status: status === "waiting" ? status : "saving" });
    clearTimeout(timer);
    // Only a few pictures can be in nothing yet, so one that came in belongs to the draft at once.
    if (imagesOf(text.doc).some((image) => !before.has(image.id))) void run();
    else timer = setTimeout(run, QUIET);
  };

  const discard = async () => {
    const { id } = now().copy;
    clearTimeout(timer);
    unsaved.delete(key); // what is on its way does not bring it back
    try {
      if (id !== null) await del(`${DRAFTS}/${id}`).catch((e: unknown) => (isNotFound(e) ? null : Promise.reject(e)));
    } catch (e) {
      keep({});
      void run();
      throw e;
    }
    over = true;
    forget();
    void refreshLive(HANDBOOK);
  };

  const me = {
    get: now,
    watch,
    isUntouched,
    change,
    discard,
    loseArticle,
    /** Now, and not after a while. Gives whether the server has everything. */
    async save() {
      clearTimeout(timer);
      wake();
      if (isLeft()) await run();
      return !isLeft();
    },
    /** How it ended is in `published` or in `error`. */
    async publish() {
      unsaved.set(key, me);
      update({ publishing: true, error: null, status: "saving" });
      await new Promise((done) => setTimeout(done, 0)); // now that it is locked, the editor gives what it still held
      wake();
      await run();
    },
    /** It is on the page. Gives what to call when it goes. */
    show() {
      shown++;
      dismiss((outcome) => outcome.form === key);
      return () => {
        shown--;
        // Not right now: the editor goes as well, and gives what it still held.
        queueMicrotask(() => {
          if (shown || over || session.get().user?.id !== userId) return;
          if (isUntouched()) void discard().catch(() => undefined);
          else if (isStuck()) sayStuck();
          else void me.save();
        });
      };
    },
    /** "Keep this text", and not the one of the other screen. */
    keepThis() {
      const other = now().other!;
      const { id, savedAt, articleId } = other;
      keep({ id, savedAt, articleId, server: pick(other, FIELDS), sent: null }, { other: null, error: null, status: "saving" });
      return me.save();
    },
    /** "Take that text". */
    takeOther() {
      const other = now().other!;
      const { id, savedAt, articleId } = other;
      const text = pick(other, FIELDS);
      forget();
      update({ copy: { ...now().copy, id, savedAt, articleId, text, server: text, sent: null }, round: now().round + 1, other: null, error: null, status: "saved" });
    },
    /** Somebody else published. `take`: nothing was changed here yet, so their text comes on the screen. */
    goOnFrom(article: Article, take = false) {
      const { copy, round } = now();
      base = startOf(article);
      if (!take) change({ baseVersionId: base.baseVersionId });
      else if (copy.id !== null) change(base);
      else update({ copy: { ...copy, text: base, server: base } });
      if (take) update({ round: round + 1 });
    },
  };
  return me;
}

/** Goes on with what was there, or begins with `start`. What this browser kept goes first: the server did not get that. */
export async function openWriting(userId: number, articleId: number | null, draftId: number | null, start: Text | null): Promise<Writing> {
  const key = articleId !== null ? `handbook.${articleId}` : draftId !== null ? `handbook.draft.${draftId}` : NEW;
  const going = unsaved.get(key) as Writing | undefined;
  if (going) return going;
  const kept = readDraft<Partial<Copy>>(userId, key, NOTHING) as Copy;
  if (kept.text) {
    const writing = newWriting(userId, key, kept, start, "saving");
    unsaved.set(key, writing);
    void writing.save();
    return writing;
  }
  const number = draftId ?? (key === NEW && latest && JSON.stringify(latest.start) === JSON.stringify(start) ? latest.id : null);
  if (number !== null) {
    try {
      const draft = await get<Draft>(`${DRAFTS}/${number}`);
      const text = pick(draft, FIELDS);
      return newWriting(userId, key, { id: draft.id, articleId: draft.articleId, savedAt: draft.savedAt, text, changedAt: draft.savedAt, server: text, sent: null }, start, "resumed");
    } catch (e) {
      if (!start || !isNotFound(e)) throw e; // else it was published or thrown away meanwhile
    }
  }
  if (!start) throw new ApiError(404, "not_found", "not_found");
  return newWriting(userId, key, { id: null, articleId, savedAt: null, text: start, changedAt: "", server: start, sent: null }, start, "begun");
}

import { ApiError, keepUnsent, refreshLive, session, setLive, stateOf, tell, untilConfirmed, useLive, watched } from "@rond/ui";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Comment, Project, ProjectRow } from "../../shared/projects/contract";
import { openIn, rowOf, settled, type Change, type Which } from "./rows";

export interface ProjectList {
  projects: ProjectRow[];
}

/** What this file needs to know of a project, or of an idea or a plan. */
export interface Thing {
  id: number;
  /** Something that you have not seen. */
  news: boolean;
  /** How many. The thing itself has all of them. */
  comments: number;
}
export type Full<T extends Thing> = Omit<T, "comments"> & { comments: Comment[] };
/** One kind of thing: where its lists are, and how an answer finds its place in them. */
export interface Shelf<T extends Thing, F extends Full<T>> {
  /** What a list is called in an answer. */
  name: string;
  /** The list of what is open. Everything else about them is below this address. */
  url: string;
  /** The list of what is over. */
  over: string;
  counts: string;
  one: (id: number) => string;
  rowOf: (full: F) => T;
  settled: (list: T[], row: T, which: Which) => T[];
  /** What was done here and the server has not confirmed yet. On top of whatever comes in, so nothing jumps back. */
  waiting: ReturnType<typeof watched<Change<T>[]>>;
}
const shelves: { waiting: { set: (none: []) => void } }[] = [];
export function newShelf<T extends Thing, F extends Full<T>>(name: string, over: string, ways: Pick<Shelf<T, F>, "rowOf" | "settled">): Shelf<T, F> {
  const url = `/api/${name}`;
  const shelf = { name, url, over: `${url}/${over}`, counts: `${url}/counts`, one: (id: number) => `${url}/${id}`, waiting: watched<Change<T>[]>([]), ...ways };
  shelves.push(shelf);
  return shelf;
}
export const PROJECTS = newShelf<ProjectRow, Project>("projects", "done", { rowOf, settled });
export const projectUrl = PROJECTS.one;

/** What a call can answer with: the thing, the whole board, or that something is gone. null: there was nothing to do. */
type Answer<F = Project> = F | ProjectList | { gone: number } | null;
/** A press: what it asks of the server, and what it does to the screen meanwhile. */
export interface Step<T extends Thing = ProjectRow, F extends Full<T> = Full<T>, A extends Answer<F> = Answer<F>> {
  call: () => Promise<A>;
  how?: Change<T>;
  /** Left out: it is about a project. */
  on?: Shelf<T, F>;
}

/** One after the other: an answer has everything in it that was asked before, and two moves arrive in their order. */
let line = { last: Promise.resolve() as Promise<unknown>, over: false };
/** Longer than this and there is no answer coming: on a phone a request can hang for minutes, and everything behind it. */
const PATIENCE = 20_000;
/** What waits in the old one is not sent any more. */
function newLine() {
  line.over = true;
  line = { last: Promise.resolve(), over: false };
}
let who = session.get().user?.id;
session.watch(() => {
  const now = session.get().user?.id;
  if (now === who) return;
  who = now;
  newLine();
  for (const shelf of shelves) shelf.waiting.set([]);
});

/** Whether it may have worked all the same. */
export const isUnsure = (error: unknown) => error instanceof ApiError && error.code === "no_answer";
/** Its own text says how it ended, so in front of that there is only what it is about. */
export const saysItself = (error: unknown) => isUnsure(error) || (error instanceof ApiError && error.code === "vote_late");
/** The answer, or an error when there is none in time: `giveUp` hears that first. What comes in after that is only a reason to look again. */
function inTime<A>(url: string, call: () => Promise<A>, giveUp: () => void): Promise<A> {
  return new Promise((resolve, reject) => {
    const noAnswer = () => reject(new ApiError(0, "no_answer", "no_answer"));
    let late = false;
    const timer = setTimeout(() => ((late = true), giveUp(), noAnswer()), PATIENCE);
    const again = () => late && void refreshLive(url);
    call()
      .then(resolve, (error) => (error instanceof ApiError ? reject(error) : noAnswer()))
      .finally(() => (clearTimeout(timer), again()));
  });
}

const listAt = <T extends Thing, F extends Full<T>>(on: Shelf<T, F>, url: string) => (stateOf(url).data as Record<string, T[]> | undefined)?.[on.name];
/** In every list that this page has, so the answers that are still on their way and older do not count any more. */
function changeLists<T extends Thing, F extends Full<T>>(on: Shelf<T, F>, how: (list: T[], which: Which) => T[]) {
  for (const [url, which] of [[on.url, "open"], [on.over, "done"]] as const) {
    const list = listAt(on, url);
    if (list) setLive(url, { [on.name]: how(list, which) });
  }
}
function show<T extends Thing, F extends Full<T>>(on: Shelf<T, F>, answer: Answer<F>) {
  if (!answer) return;
  if ("gone" in answer) return changeLists(on, (list) => list.filter(({ id }) => id !== answer.gone));
  if ("projects" in answer) {
    setLive(PROJECTS.url, answer);
    for (const { id, column } of answer.projects) {
      const one = stateOf(projectUrl(id)).data as Project | undefined;
      if (one && one.column !== column) setLive(projectUrl(id), { ...one, column });
    }
    return;
  }
  if (stateOf(on.one(answer.id)).data) setLive(on.one(answer.id), answer);
  changeLists(on, (list, which) => on.settled(list, on.rowOf(answer), which));
}

/** Does something. It is on the screen at once, and gone again when it failed: then this throws. When no answer comes, what waits behind it fails as well. */
export function change<T extends Thing = ProjectRow, F extends Full<T> = Full<T>, A extends Answer<F> = Answer<F>>({ call, how, on = PROJECTS as unknown as Shelf<T, F> }: Step<T, F, A>): Promise<A> {
  const { waiting } = on;
  const me = session.get().user?.id;
  if (how) waiting.set([...waiting.get(), how]);
  const drop = () => how && waiting.set(waiting.get().filter((one) => one !== how));
  const mine = line;
  const work = mine.last.then(async () => {
    let answer: A;
    try {
      if (session.get().user?.id !== me) throw new DOMException("Somebody else is here now", "AbortError");
      if (mine.over) throw new ApiError(0, "offline", "offline"); // the one before it got no answer
      answer = await inTime(on.url, call, () => mine === line && newLine());
      // The session ended meanwhile, and somebody else signed in on this page: what the first one may see is not for them.
      if (session.get().user?.id !== me) throw new DOMException("Somebody else is here now", "AbortError");
    } catch (error) {
      drop();
      void refreshLive(on.url); // somebody else was first, or only the answer got lost
      throw error;
    }
    drop();
    show(on, answer);
    return answer;
  });
  mine.last = work.catch(() => undefined);
  untilConfirmed(work);
  return work;
}

/** Their session ended before the server did this. They hear it once they are back. */
export function keepLost(me: number | undefined, name: string, error: unknown) {
  const now = session.get().user?.id;
  if (now !== undefined && now !== me) return; // somebody else is here: the name can be of a hidden project
  const ended = error instanceof ApiError ? error.status === 401 : session.get().ended;
  if (me && ended) keepUnsent(me, `project.${name}`, { title: name, page: location.pathname, failed: { text: "sending.notDone", link: "projects.look" } });
}

export interface Problem {
  /** What it was about. */
  name: string;
  text: string;
  error: unknown;
}
/** For a press without a dialog. When it fails, `problems` says so until somebody closes it; who walked on hears it on the next page. */
export function useRun() {
  const [problems, setProblems] = useState<Problem[]>([]);
  const here = useRef(false);
  useLayoutEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);
  const add = (problem: Problem) => setProblems((now) => [...now.filter((one) => one.text !== problem.text), problem]);
  const close = (text: string) => setProblems((now) => now.filter((one) => one.text !== text));
  const run = <T extends Thing, F extends Full<T>>(step: Step<T, F>, name: string, text: string) => {
    const me = session.get().user?.id;
    close(text); // that was about the time before
    void change(step).catch((error) => {
      keepLost(me, name, error);
      if (here.current) add({ name, text, error });
      else if (session.get().user?.id === me) tell({ form: `project.${name}`, title: name, text: saysItself(error) ? "sending.unsure" : "sending.notDone", error });
    });
  };
  return { run, add, problems, close };
}

const withChanges = <T>(all: T[], changes: Change<T>[]) => changes.reduce((now, how) => how(now), all);

/** What is open and, when asked for, what is over: in one list, because a project that is put back goes from one to the other. */
export function useLists<T extends Thing, F extends Full<T>>(shelf: Shelf<T, F>, { on = true, over = false }: { /** false: do not ask. */ on?: boolean; over?: boolean } = {}) {
  const changes = useSyncExternalStore(shelf.waiting.watch, shelf.waiting.get);
  const first = useLive<Record<string, T[]>>(on ? shelf.url : null);
  const second = useLive<Record<string, T[]>>(over ? shelf.over : null);
  const ready = !!first.data && (!over || !!second.data);
  const open = first.data?.[shelf.name] ?? [];
  return {
    ready,
    all: withChanges([...open, ...(second.data?.[shelf.name] ?? []).filter((p) => !open.some(({ id }) => id === p.id))], changes),
    failed: !ready && !!(first.error || second.error),
    refresh: () => Promise.all([first.refresh(), second.refresh()]),
  };
}

/** The projects on the board in their order and, when asked for, the finished ones. */
export function useProjects({ on, done }: { /** false: do not ask. */ on?: boolean; done?: boolean } = {}) {
  const { ready, all, ...rest } = useLists(PROJECTS, { on, over: done });
  return { projects: ready ? openIn(all) : undefined, done: all.filter((p) => p.doneAt), ...rest };
}

/** One thing with what was said about it. What the lists know already is there at once. */
export function useOne<T extends Thing, F extends Full<T>>(on: Shelf<T, F>, id: number | null, lists: T[]) {
  const changes = useSyncExternalStore(on.waiting.watch, on.waiting.get);
  const { data, error, refresh } = useLive<F>(id ? on.one(id) : null);
  const missing = error instanceof ApiError && error.status === 404;
  const inList = lists.find((p) => p.id === id);
  const row = data ? on.rowOf(data) : inList;
  // Opening it was enough to have seen it. The lists hear that later, the mark goes now.
  const news = !!data && !!inList?.news;
  /** What came in with the answer to a change. That does not count as reading it, so it is asked for once more. */
  const unread = !!data?.news;
  useEffect(() => {
    if (!news || !id) return;
    changeLists(on, (list) => list.map((p) => (p.id === id ? { ...p, news: false } : p)));
    void (async () => {
      if (unread) await refreshLive(on.one(id));
      await refreshLive(on.counts);
    })();
  }, [news, unread, id]);
  return { row: missing || !row ? undefined : withChanges([row], changes)[0], full: missing ? undefined : data, missing, failed: !!error && !data, refresh: useCallback(() => refresh(), [refresh]) };
}

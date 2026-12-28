import { ApiError, keepUnsent, refreshLive, session, setLive, stateOf, tell, untilConfirmed, useLive, watched } from "@rond/ui";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Project, ProjectRow } from "../../shared/projects/contract";
import { edit, openIn, rowOf, settled, type Change } from "./rows";

export interface ProjectList {
  projects: ProjectRow[];
}
const OPEN = "/api/projects";
const DONE = `${OPEN}/done`;
export const COUNTS = `${OPEN}/counts`;
export const projectUrl = (id: number) => `${OPEN}/${id}`;

/** What a call can answer with: the project, the whole board, or that something is gone. null: there was nothing to do. */
type Answer = Project | ProjectList | { gone: number } | null;
/** A press: what it asks of the server, and what it does to the screen meanwhile. */
export interface Step {
  call: () => Promise<Answer>;
  how?: Change;
}

/** What was done here and the server has not confirmed yet. On top of whatever comes in, so nothing jumps back. */
const waiting = watched<Change[]>([]);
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
  waiting.set([]);
});

/** Whether it may have worked all the same. */
export const isUnsure = (error: unknown) => error instanceof ApiError && error.code === "no_answer";
/** The answer, or an error when there is none in time: `giveUp` hears that first. What comes in after that is only a reason to look again. */
function inTime<A>(call: () => Promise<A>, giveUp: () => void): Promise<A> {
  return new Promise((resolve, reject) => {
    const noAnswer = () => reject(new ApiError(0, "no_answer", "no_answer"));
    let late = false;
    const timer = setTimeout(() => ((late = true), giveUp(), noAnswer()), PATIENCE);
    const again = () => late && void refreshLive(OPEN);
    call()
      .then(resolve, (error) => (error instanceof ApiError ? reject(error) : noAnswer()))
      .finally(() => (clearTimeout(timer), again()));
  });
}

const listAt = (url: string) => (stateOf(url).data as ProjectList | undefined)?.projects;
const oneAt = (id: number) => stateOf(projectUrl(id)).data as Project | undefined;
/** In every list that this page has, so the answers that are still on their way and older do not count any more. */
function show(answer: Answer) {
  if (!answer) return;
  const change = (how: (list: ProjectRow[], which: "open" | "done") => ProjectRow[]) => {
    for (const [url, which] of [[OPEN, "open"], [DONE, "done"]] as const) {
      const list = listAt(url);
      if (list) setLive(url, { projects: how(list, which) });
    }
  };
  if ("gone" in answer) return change((list) => list.filter((p) => p.id !== answer.gone));
  if ("projects" in answer) {
    setLive(OPEN, answer);
    for (const { id, column } of answer.projects) {
      const one = oneAt(id);
      if (one && one.column !== column) setLive(projectUrl(id), { ...one, column });
    }
    return;
  }
  if (oneAt(answer.id)) setLive(projectUrl(answer.id), answer);
  change((list, which) => settled(list, rowOf(answer), which));
}

/** Does something. It is on the screen at once, and gone again when it failed: then this throws. When no answer comes, what waits behind it fails as well. */
export function change<A extends Answer>({ call, how }: { call: () => Promise<A>; how?: Change }): Promise<A> {
  const me = session.get().user?.id;
  if (how) waiting.set([...waiting.get(), how]);
  const drop = () => how && waiting.set(waiting.get().filter((one) => one !== how));
  const mine = line;
  const work = mine.last.then(async () => {
    let answer: A;
    try {
      if (session.get().user?.id !== me) throw new DOMException("Somebody else is here now", "AbortError");
      if (mine.over) throw new ApiError(0, "offline", "offline"); // the one before it got no answer
      answer = await inTime(call, () => mine === line && newLine());
      // The session ended meanwhile, and somebody else signed in on this page: what the first one may see is not for them.
      if (session.get().user?.id !== me) throw new DOMException("Somebody else is here now", "AbortError");
    } catch (error) {
      drop();
      void refreshLive(OPEN); // somebody else was first, or only the answer got lost
      throw error;
    }
    drop();
    show(answer);
    return answer;
  });
  mine.last = work.catch(() => undefined);
  untilConfirmed(work);
  return work;
}

/** Their session ended before the server did this. They hear it once they are back. */
export function keepLost(me: number | undefined, name: string, error: unknown) {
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
  const run = (step: Step, name: string, text: string) => {
    const me = session.get().user?.id;
    close(text); // that was about the time before
    void change(step).catch((error) => {
      keepLost(me, name, error);
      if (here.current) add({ name, text, error });
      else if (session.get().user?.id === me) tell({ form: `project.${name}`, title: name, text: isUnsure(error) ? "sending.unsure" : "sending.notDone", error });
    });
  };
  return { run, add, problems, close };
}

const useWaiting = () => useSyncExternalStore(waiting.watch, waiting.get);
const withChanges = (all: ProjectRow[], changes: Change[]) => changes.reduce((now, how) => how(now), all);

/** The projects on the board in their order and, when asked for, the finished ones. */
export function useProjects({ on = true, done = false }: { /** false: do not ask. */ on?: boolean; done?: boolean } = {}) {
  const changes = useWaiting();
  const board = useLive<ProjectList>(on ? OPEN : null);
  const finished = useLive<ProjectList>(done ? DONE : null);
  const ready = !!board.data && (!done || !!finished.data);
  const open = board.data?.projects ?? [];
  // In one list, because a project that is put back goes from one to the other.
  const all = withChanges([...open, ...(finished.data?.projects ?? []).filter((p) => !open.some(({ id }) => id === p.id))], changes);
  return {
    projects: ready ? openIn(all) : undefined,
    done: all.filter((p) => p.doneAt),
    failed: !ready && !!(board.error || finished.error),
    refresh: () => Promise.all([board.refresh(), finished.refresh()]),
  };
}

/** One project with what was said about it. What the lists know already is there at once. */
export function useProject(id: number | null, lists: ProjectRow[]) {
  const changes = useWaiting();
  const { data, error, refresh } = useLive<Project>(id ? projectUrl(id) : null);
  const missing = error instanceof ApiError && error.status === 404;
  const row = data ? rowOf(data) : lists.find((p) => p.id === id);
  const inList = lists.find((p) => p.id === id);
  // Opening it was enough to have seen it. The lists hear that later, the mark goes now.
  const news = !!data && !!inList?.news;
  /** What came in with the answer to a change. That does not count as reading it, so it is asked for once more. */
  const unread = !!data?.news;
  useEffect(() => {
    if (!news || !id) return;
    for (const url of [OPEN, DONE]) {
      const list = listAt(url);
      if (list) setLive(url, { projects: edit(id, () => ({ news: false }))(list) });
    }
    void (async () => {
      if (unread) await refreshLive(projectUrl(id));
      await refreshLive(COUNTS);
    })();
  }, [news, unread, id]);
  return { project: missing || !row ? undefined : withChanges([row], changes)[0], comments: data?.comments, missing, failed: !!error && !data, refresh: useCallback(() => refresh(), [refresh]) };
}

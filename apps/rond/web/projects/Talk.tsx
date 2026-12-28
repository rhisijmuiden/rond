import { At, Avatar, Button, ConfirmDialog, IconButton, LoadFailed, Loading, Reason, Textarea, cx, del, post, useSending, useSession } from "@rond/ui";
import { LockKeyhole, Trash2 } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useSearchParams } from "react-router-dom";
import type { Comment } from "../../shared/projects/contract";
import type { Attachment } from "../contract";
import { pictures } from "../screenshots/pictures";
import { MAX } from "../tickets/answer";
import { Text } from "../tickets/Thread";
import { opening, type Opened } from "./parts";
import { change, type Full, type Shelf, type Thing } from "./store";

/** `keepPlace` of @rond/ui, but for what scrolls: the dialog. Who types a reaction stays where he is when another one comes in. */
function useKeepPlaceIn() {
  const focused = document.activeElement!;
  const { top } = focused.getBoundingClientRect();
  useLayoutEffect(() => {
    if (document.activeElement !== focused) return;
    let box = focused.parentElement;
    while (box && !/auto|scroll/.test(getComputedStyle(box).overflowY)) box = box.parentElement;
    (box ?? document.scrollingElement!).scrollTop += focused.getBoundingClientRect().top - top;
  });
}

/** What somebody is writing is kept, as an answer in a ticket. There are no pictures in it. */
export const EMPTY = { attachments: [] as Attachment[], body: "" };

/** What it is about: a project, or an idea or a plan. */
interface About<T extends Thing, F extends Full<T>> {
  /** Left out: a project. */
  on?: Shelf<T, F>;
  url: string;
  /** Where the words are kept. */
  draft: string;
  /** How the address opens it. */
  open: Opened;
  title: string;
  /** Said now, only staff may read it. */
  hidden?: boolean;
  /** Delete what somebody else said. */
  erase: boolean;
}

function Say<T extends Thing, F extends Full<T>>({ about: p }: { about: About<T, F> }) {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  const id = useId();
  const form = useSending<typeof EMPTY, F>(p.draft, EMPTY, pictures);
  const { draft, phase, error, sent } = form;
  const [empty, setEmpty] = useState(false);
  const [posted, setPosted] = useState(0);
  // It stands above the box now, so no line has to say it after this closes.
  useEffect(() => {
    if (!sent) return;
    form.seen();
    setPosted((times) => times + 1);
  }, [sent]);
  const body = draft.body.trim();
  const wrong = empty && !body ? t("projects.talk.empty") : body.length > MAX && t("report.tooLong", { length: body.length, max: MAX });
  const send = () => {
    setEmpty(!body);
    if (!body || body.length > MAX) return;
    // Said under "only fixers read this", it stays that way, also when somebody shows the project at this very moment.
    const words = { body, ...(p.hidden && { staffOnly: true }) };
    void form.send({
      post: () => change<T, F, F>({ on: p.on, call: () => post<F>(`${p.url}/comments`, words) }),
      onSent: () => undefined,
      outcome: () => ({ text: "projects.talk.posted" }),
      title: p.title,
      page: `${pathname}?${opening(p.open, params)}`,
    });
  };
  return (
    <form onSubmit={(e) => (e.preventDefault(), send())} className="mt-4">
      <label htmlFor={id} className="mb-1.5 block font-semibold">{t("projects.talk.yours")}</label>
      <div className="flex flex-wrap items-end gap-2.5">
        <div className="grid min-w-0 flex-1 basis-40">
          <Textarea id={id} rows={1} value={draft.body} readOnly={!!phase} onChange={(e) => form.change({ body: e.target.value })} aria-describedby={`${id}-hint`} aria-invalid={!!wrong || undefined} className="min-h-[46px]!" />
        </div>
        <Button type="submit" loading={!!phase} className="min-h-[46px]">{t("projects.talk.post")}</Button>
      </div>
      <p id={`${id}-hint`} className={cx("mt-1.5 text-small", wrong ? "font-semibold text-bad" : "text-muted")}>{wrong || t(p.hidden ? "projects.talk.forStaff" : "projects.talk.forAll")}</p>
      {!!error && <div className="mt-3"><Reason form={form} /></div>}
      <p role="status" className="sr-only">{posted > 0 && <span key={posted}>{t("projects.talk.posted", { title: p.title })}</span>}</p>
    </form>
  );
}

/** What was said about something, and the box to say something. `here`: somebody came for this. */
export function Talk<T extends Thing, F extends Full<T>>({ about: p, comments, failed, onRetry, here }: { about: About<T, F>; /** undefined: not loaded yet. */ comments?: Comment[]; failed: boolean; onRetry: () => unknown; here?: boolean }) {
  const { t } = useTranslation();
  const { user } = useSession();
  const id = useId();
  const title = useRef<HTMLHeadingElement>(null);
  const [gone, setGone] = useState<Comment | null>(null);
  useKeepPlaceIn();
  // After the dialog is open and has given it the focus.
  useEffect(() => void (here && requestAnimationFrame(() => title.current?.scrollIntoView({ block: "start" }))), [here]);
  return (
    <section aria-labelledby={id} className="min-w-0">
      <h3 ref={title} id={id} data-autofocus={here || undefined} tabIndex={-1} className="mb-3 scroll-mt-2 font-sans font-semibold outline-none!">{t("projects.talk.title")}</h3>
      {!comments && (failed ? <LoadFailed onRetry={onRetry} /> : <Loading />)}
      {comments?.length === 0 && <p className="mb-4 text-small text-muted">{t("projects.talk.none")}</p>}
      <ol className="space-y-3.5">
        {comments?.map((c) => {
          const name = c.author?.name ?? t("who.deleted");
          return (
            <li key={c.id} className="flex gap-2.5">
              <Avatar id={c.author?.id ?? null} name={name} className="mt-1 size-7 text-[0.6875rem]" />
              <div className={cx("min-w-0 flex-1 rounded-lg rounded-tl-[4px] px-3.5 py-2.5", c.staffOnly ? "bg-warn-soft" : "bg-surface-2")}>
                <div className="flex items-start gap-2">
                  <p className="min-w-0 flex-1 text-small"><span className="font-semibold">{name}</span> <At iso={c.at} className="text-muted" /></p>
                  {(c.author?.id === user!.id || p.erase) && (
                    <IconButton label={t("projects.talk.delete", { name })} onClick={() => setGone(c)} className="-my-3 -mr-3"><Trash2 className="size-4" aria-hidden /></IconButton>
                  )}
                </div>
                {c.staffOnly && <p className="flex items-center gap-1.5 text-xs font-semibold text-warn"><LockKeyhole className="size-3.5" aria-hidden />{t("ticket.staffOnly")}</p>}
                <Text>{c.body}</Text>
              </div>
            </li>
          );
        })}
      </ol>
      <Say about={p} />
      {gone && (
        <ConfirmDialog title={t("projects.talk.deleteTitle")} action={t("common.delete")} onConfirm={async () => void (await change<T, F, F>({ on: p.on, call: () => del<F>(`${p.url}/comments/${gone.id}`) }))} onClose={() => setGone(null)}>
          {t("projects.talk.deleteText")}
        </ConfirmDialog>
      )}
    </section>
  );
}

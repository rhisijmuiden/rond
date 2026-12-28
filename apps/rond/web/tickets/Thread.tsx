import { At, Avatar, Button, Card, askedAt, cx, lastUsed, useKeepPlace, useSession } from "@rond/ui";
import { ArrowDown, ArrowUp, Lock } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { Message, Person, Ticket } from "../contract";
import { Gallery } from "../screenshots/Gallery";
import { ticketUrl } from "./actions";
import { Files, MailMark, MailNotes } from "./ByMail";
import { sentenceOf } from "./events";
import { splitLinks } from "./links";
import { lastOf, moveMark, newIn, type Mark } from "./mark";
import { useNameOf, useNamesIn } from "./parts";

/** What someone wrote, with its line breaks. Web addresses can be clicked. */
export function Text({ children }: { children: string }) {
  return (
    <p className="max-w-prose whitespace-pre-wrap [overflow-wrap:anywhere]">
      {splitLinks(children).map((part, i) =>
        part.link ? (
          <a key={i} href={part.text} target="_blank" rel="noopener noreferrer" className="text-link underline underline-offset-3">
            {part.text}
          </a>
        ) : (
          part.text
        ),
      )}
    </p>
  );
}

interface PostProps extends Pick<Message, "body" | "attachments" | "files" | "mail"> {
  author: Person | null;
  at: string;
  /** Shown with the name. */
  mark?: ReactNode;
  className?: string;
}

function Post({ author, at, body, attachments, files, mail, mark, className }: PostProps) {
  const { t } = useTranslation();
  const name = author?.name ?? t("who.deleted");
  return (
    <Card className={cx("@container p-4 md:px-5", className)}>
      <header className="mb-2.5 flex items-center gap-2.5">
        <Avatar id={author?.id ?? null} name={name} className="size-8 text-[0.6875rem]" />
        <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2.5">
          <h3 className="max-w-full min-w-[min(100%,7rem)] flex-1 font-semibold [overflow-wrap:anywhere] @min-[460px]:min-w-0 @min-[460px]:flex-none">{name}</h3>
          <At iso={at} className="text-small whitespace-nowrap text-muted @min-[460px]:order-last @min-[460px]:ml-auto" />
          {mark}
          {mail && <MailMark mail={mail} at={at} />}
        </div>
      </header>
      {body && <Text>{body}</Text>}
      {attachments.length > 0 && <Gallery attachments={attachments} className={body ? "mt-3.5" : ""} />}
      {files.length > 0 && <Files files={files} className={body || attachments.length > 0 ? "mt-3.5" : ""} />}
      {mail && <MailNotes mail={mail} />}
    </Card>
  );
}

/** One quiet line about something that happened. */
function Event({ message, names }: { message: Message; names: ReadonlyMap<number, string> }) {
  const { t } = useTranslation();
  const nameOf = useNameOf();
  const { type, person, category } = message.event!;
  const short = (p: Person | null | undefined, nobody: string) => (p ? names.get(p.id)! : t(nobody));
  const values = {
    who: short(message.author, "who.somebody"),
    person: short(person, type === "helpEnded" ? "who.somebody" : "who.someone"),
    category: category && nameOf(category),
  };
  return (
    <p className="flex flex-wrap gap-x-2.5 px-[17px] text-small text-muted md:px-[21px]">
      <span aria-hidden className="mx-[13px] mt-[7px] size-1.5 shrink-0 rounded-full bg-control" />
      <span className="min-w-28 flex-1 [overflow-wrap:anywhere]">{t(`ticket.events.${sentenceOf(message)}`, values)}</span>
      <At iso={message.createdAt} className="ml-auto whitespace-nowrap" />
    </p>
  );
}

function Entry({ message, names }: { message: Message; names: ReadonlyMap<number, string> }) {
  const { t } = useTranslation();
  if (message.kind === "event") return <Event message={message} names={names} />;
  const note = message.kind === "note";
  return (
    <Post
      author={message.author}
      at={message.createdAt}
      body={message.body}
      attachments={message.attachments}
      files={message.files}
      mail={message.mail}
      className={note ? "border-warn/35 bg-warn-soft" : ""}
      mark={
        note && (
          <span className="basis-full text-small font-semibold text-warn @min-[460px]:basis-auto">
            <Lock className="mr-1 inline size-3.5 align-[-2px]" aria-hidden />
            {t("ticket.staffOnly")}
          </span>
        )
      }
    />
  );
}

/** What others wrote while the page was open: the server counts it as read, but maybe nobody was looking. */
function useNews({ id, messages }: Ticket) {
  const me = useSession().user!.id;
  const [mark, setMark] = useState<Mark>({ after: lastOf(messages), since: 0, places: new Map() });
  const list = useRef<HTMLOListElement>(null);
  const last = useRef(lastOf(messages));
  const openedAt = useRef(0);
  useEffect(() => void (openedAt.current = Date.now()), []);
  useLayoutEffect(() => {
    const before = last.current;
    last.current = lastOf(messages);
    // The page can open with what was there last time. Whether the rest is new, the list has told already.
    if (Math.abs(askedAt(ticketUrl(id)) - openedAt.current) < 1000) setMark({ after: last.current, since: 0, places: new Map() });
    else setMark((mark) => moveMark(mark, messages, before, me, lastUsed()));
  }, [id, messages, me]);

  const news = newIn(messages, mark.after, me);
  const newest = news.at(-1)?.id;
  useEffect(() => {
    if (!newest) return;
    const look = (entries: IntersectionObserverEntry[]) =>
      setMark((mark) => {
        const places = new Map(mark.places);
        for (const { target, isIntersecting, boundingClientRect } of entries) {
          const id = Number((target as HTMLElement).dataset.new);
          if (places.get(id) !== "seen") places.set(id, boundingClientRect.top < 0 ? "above" : isIntersecting ? "seen" : "below");
        }
        return { ...mark, places };
      });
    // The second one looks at everything above the window as well: with a jump a message goes past without being in view.
    const watchers = ["0px", "1000000px"].map((above) => {
      // At the bottom of the window is the button, and a name says nothing yet: a message has to begin higher than that.
      const watcher = new IntersectionObserver(look, { rootMargin: `${above} 0px -80px` });
      for (const start of list.current!.querySelectorAll("[data-new]")) watcher.observe(start);
      return watcher;
    });
    return () => watchers.forEach((watcher) => watcher.disconnect());
  }, [newest]);
  const unseen = news.filter(({ id }) => mark.places.has(id) && mark.places.get(id) !== "seen");
  return { news, newest, list, unseen, above: unseen.length > 0 && mark.places.get(unseen[0]!.id) === "above" };
}

/** The report, and everything that was said and done after it. */
export function Thread({ ticket }: { ticket: Ticket }) {
  const { t } = useTranslation();
  const names = useNamesIn(ticket);
  const { news, newest, list, unseen, above } = useNews(ticket);
  useKeepPlace();
  const jump = () => {
    const first = list.current!.querySelector(`[data-new="${unseen[0]!.id}"]`)!.closest("li")!;
    first.focus({ preventScroll: true });
    first.scrollIntoView();
  };
  const Arrow = above ? ArrowUp : ArrowDown;
  return (
    <>
      <ol ref={list} aria-label={t("ticket.thread")} className="space-y-3">
        <li>
          <Post author={ticket.reporter} at={ticket.createdAt} body={ticket.body} attachments={ticket.attachments} files={ticket.files} mail={ticket.mail} />
        </li>
        {ticket.messages.map((message) => (
          <li key={message.id} tabIndex={-1} className="scroll-mt-4">
            {news.includes(message) && <span data-new={message.id} className="block" />}
            {message === news[0] && (
              <p className="mb-3 flex items-center gap-2.5 text-small font-semibold text-link after:h-px after:flex-1 after:bg-brand">
                {t("ticket.new")}
              </p>
            )}
            <Entry message={message} names={names} />
          </li>
        ))}
      </ol>
      <p role="status" className="sr-only">
        {news.length > 0 && <span key={newest}>{t("ticket.newMessages", { count: news.length })}</span>}
      </p>
      {unseen.length > 0 && (
        <Button size="sm" icon={<Arrow className="size-4" aria-hidden />} onClick={jump} className={cx("fixed inset-x-0 z-5 mx-auto w-fit shadow-card md:max-lg:left-59", above ? "top-[calc(var(--standstill,0px)+1rem)]" : "bottom-(--outcomes,1rem)")}>
          {t("ticket.newMessages", { count: unseen.length })}
        </Button>
      )}
    </>
  );
}

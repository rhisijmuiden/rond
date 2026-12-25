import { At, Avatar, Card, cx } from "@rond/ui";
import { Lock } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { Attachment, Message, Person, Ticket } from "../contract";
import { Gallery } from "../screenshots/Gallery";
import { sentenceOf } from "./events";
import { splitLinks } from "./links";
import { useNameOf, useNamesIn } from "./parts";

/** What someone wrote, with its line breaks. Web addresses can be clicked. */
function Text({ children }: { children: string }) {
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

function Post({ author, at, body, attachments, mark, className }: { author: Person | null; at: string; body: string; attachments: Attachment[]; /** Shown with the name. */ mark?: ReactNode; className?: string }) {
  const { t } = useTranslation();
  const name = author?.name ?? t("who.deleted");
  return (
    <Card className={cx("@container p-4 md:px-5", className)}>
      <header className="mb-2.5 flex items-center gap-2.5">
        <Avatar id={author?.id ?? null} name={name} className="size-8 text-[0.6875rem]" />
        <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2.5">
          <h3 className="max-w-full flex-1 font-semibold [overflow-wrap:anywhere] @min-[460px]:flex-none">{name}</h3>
          <At iso={at} className="text-small whitespace-nowrap text-muted @min-[460px]:order-last @min-[460px]:ml-auto" />
          {mark}
        </div>
      </header>
      {body && <Text>{body}</Text>}
      {attachments.length > 0 && <Gallery attachments={attachments} className={body ? "mt-3.5" : ""} />}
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
    <p className="flex gap-2.5 px-[17px] text-small text-muted md:px-[21px]">
      <span aria-hidden className="mx-[13px] mt-[7px] size-1.5 shrink-0 rounded-full bg-control" />
      <span className="[overflow-wrap:anywhere]">{t(`ticket.events.${sentenceOf(message)}`, values)}</span>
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

/** The report, and everything that was said and done after it. */
export function Thread({ ticket }: { ticket: Ticket }) {
  const { t } = useTranslation();
  const names = useNamesIn(ticket);
  return (
    <ol aria-label={t("ticket.thread")} className="space-y-3">
      <li>
        <Post author={ticket.reporter} at={ticket.createdAt} body={ticket.body} attachments={ticket.attachments} />
      </li>
      {ticket.messages.map((message) => (
        <li key={message.id}>
          <Entry message={message} names={names} />
        </li>
      ))}
    </ol>
  );
}

import { Button, Mono, Since, cx } from "@rond/ui";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { TicketSummary } from "../contract";
import { SoftwareChip } from "../software/parts";
import { Faces, News, StatusChip, TicketLink, UrgentChip, useNameOf } from "./parts";

/** Four columns when the list is wide enough, and otherwise one card for every ticket: with who is on it on the right, or on a phone at the bottom. */
export const COLUMNS = "@min-[600px]:grid @min-[600px]:grid-cols-[minmax(0,1fr)_8.25rem_7.75rem_4.25rem] @min-[600px]:gap-x-3";

function Who({ ticket, names, onTake }: Pick<Props, "ticket" | "names" | "onTake">) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const { assignee, helpers, title } = ticket;
  if (assignee)
    return (
      <span className="flex min-w-0 items-center gap-2" title={[assignee, ...helpers].map((p) => p.name).join(", ")}>
        <Faces people={[assignee, ...helpers].slice(0, 2)} className="size-7 text-[0.6875rem]" />
        <span className="truncate">{names.get(assignee.id)}</span>
        {helpers.length > 1 && (
          <span aria-hidden className="text-small text-muted">
            {/* In one piece, or a page that a browser translates keeps the old number. */}
            {`+${helpers.length - 1}`}
          </span>
        )}
        {helpers.length > 0 && <span className="sr-only">{t("tickets.withHelp", { names: helpers.map((h) => names.get(h.id)).join(", ") })}</span>}
      </span>
    );
  if (!onTake) return <span className="text-muted">{t("who.nobody")}</span>;
  const take = async () => {
    setBusy(true);
    await onTake();
    setBusy(false);
  };
  return (
    <Button size="sm" variant="secondary" loading={busy} aria-label={t("tickets.takeOne", { title })} className="relative z-1 scroll-mt-24" onClick={() => void take()}>
      {t("tickets.take")}
    </Button>
  );
}

interface Props {
  ticket: TicketSummary;
  /** How to call everyone in this list, see `shortNames`. */
  names: ReadonlyMap<number, string>;
  /** Shows a button to take a ticket nobody has yet. */
  onTake?: () => Promise<void>;
  /** Just came in: lights up for a moment. */
  arrived?: boolean;
  /** The pointer is on this ticket (or no longer), so the picture can point it out. */
  onPoint?: (id: number | null) => void;
}

/** One ticket in a list. The whole row opens it; the title is the link. */
export function TicketRow({ ticket, names, onTake, arrived, onPoint }: Props) {
  const { t } = useTranslation();
  const nameOf = useNameOf();
  return (
    <li
      onPointerEnter={onPoint && (() => onPoint(ticket.id))}
      onPointerLeave={onPoint && (() => onPoint(null))}
      className={cx("relative grid grid-cols-[minmax(0,1fr)_auto] gap-y-2 border-b border-line px-4 py-3.5 transition-colors last:border-b-0 hover:bg-surface-2 @min-[600px]:items-center @min-[600px]:px-[18px]", COLUMNS, arrived && "arrived")}
    >
      <div className="col-span-2 row-start-2 min-w-0 @min-[430px]:col-span-1 @min-[600px]:row-start-1">
        <TicketLink id={`ticket-${ticket.id}`} ticket={ticket.id} className="scroll-mt-24 text-[0.9375rem] leading-snug font-semibold [overflow-wrap:anywhere] after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:rounded-md focus-visible:after:outline-3 focus-visible:after:-outline-offset-3 focus-visible:after:outline-(--ui-focus)">
          {ticket.title}
        </TicketLink>
        <p className="mt-0.5 text-small [overflow-wrap:anywhere] text-muted *:mr-2">
          {/* With real spaces, or a screen reader makes one word of it. */}
          <Mono>{ticket.id}</Mono> <span>{nameOf(ticket.category.name)}</span> <span>{ticket.reporter ? names.get(ticket.reporter.id) : t("who.deleted")}</span> {ticket.unread && <News />}
        </p>
        {ticket.software && <p className="mt-1 flex"><SoftwareChip software={ticket.software} /></p>}
      </div>
      <div className="row-start-1 flex flex-wrap gap-1.5 *:whitespace-normal @min-[600px]:col-start-2 @min-[600px]:*:whitespace-nowrap">
        <StatusChip status={ticket.status} />
        {ticket.urgent && <UrgentChip />}
      </div>
      <div className="col-span-2 row-start-3 min-w-0 @min-[430px]:col-span-1 @min-[430px]:col-start-2 @min-[430px]:row-start-2 @min-[430px]:ml-4 @min-[430px]:max-w-40 @min-[430px]:place-self-end @min-[600px]:col-start-3 @min-[600px]:row-start-1 @min-[600px]:ml-0 @min-[600px]:place-self-auto @min-[600px]:self-center">
        <Who ticket={ticket} names={names} onTake={onTake} />
      </div>
      <Since iso={ticket.closedAt ?? ticket.createdAt} className="col-start-2 row-start-1 justify-self-end pl-2 text-small whitespace-nowrap text-muted @min-[600px]:col-start-4 @min-[600px]:justify-self-auto @min-[600px]:pl-0 @min-[600px]:text-sm" />
    </li>
  );
}

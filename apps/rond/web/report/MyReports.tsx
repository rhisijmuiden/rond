import { Button, Card, LoadFailed, Loading, Mono, Ring, cx, useLive } from "@rond/ui";
import { ChevronRight } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import type { TicketList, TicketSummary } from "../contract";
import { firstName } from "../tickets/names";
import { News, StatusRing } from "../tickets/parts";

const useMine = () => useLive<TicketList>("/api/tickets/mine");
/** More than this only on request, except when there is news: the form next to it matters more. */
const FEW = 6;

function Report({ ticket }: { ticket: TicketSummary }) {
  const { t } = useTranslation();
  const name = ticket.assignee && firstName(ticket.assignee.name);
  return (
    <li className="border-t border-line first:border-t-0">
      <Link to={`/tickets/${ticket.id}`} className="-mx-2.5 flex items-center gap-3.5 rounded-md px-2.5 py-3 transition-colors hover:bg-surface-2">
        <StatusRing status={ticket.status} />
        <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
          <span className="line-clamp-2 leading-snug font-semibold">{ticket.title}</span>
          <span className="flex flex-wrap gap-x-3 text-[13px] text-muted">
            <span className={cx(ticket.status === "waiting" && "font-semibold text-warn")}>{t(`mine.line.${ticket.status}`, { name })}</span>
            {ticket.unread && <News />}
          </span>
        </span>
        <Mono className="text-muted">{ticket.id}</Mono>
      </Link>
    </li>
  );
}

/** What this person reported, with a ring that closes as it gets done. */
export function MyReports() {
  const { t } = useTranslation();
  const { data, error, refresh } = useMine();
  const [all, setAll] = useState(false);
  const shown = data?.tickets.filter((ticket, i) => all || i < FEW || ticket.unread) ?? [];
  return (
    <Card className="p-5 md:p-[22px]">
      <h2 className="pb-2 text-lg leading-snug tracking-tight">{t("mine.title")}</h2>
      {!data ? (
        error ? (
          <LoadFailed onRetry={() => void refresh()} />
        ) : (
          <Loading />
        )
      ) : data.tickets.length === 0 ? (
        <div className="flex items-center gap-3.5 py-2">
          <Ring value={0} />
          <p className="text-muted">{t("mine.empty")}</p>
        </div>
      ) : (
        <>
          <ul>
            {shown.map((ticket) => (
              <Report key={ticket.id} ticket={ticket} />
            ))}
          </ul>
          {shown.length < data.tickets.length && (
            <Button variant="ghost" size="sm" className="-ml-3.5" onClick={() => setAll(true)}>
              {t("mine.all", { total: data.tickets.length })}
            </Button>
          )}
        </>
      )}
    </Card>
  );
}

/** On a phone "My reports" is below the form: this says at the top that someone answered. */
export function Answered() {
  const { t } = useTranslation();
  const unread = useMine().data?.tickets.filter((ticket) => ticket.unread) ?? [];
  if (unread.length === 0) return null;
  return (
    <ul className="mb-5 space-y-2 lg:hidden">
      {unread.slice(0, 3).map((ticket) => (
        <li key={ticket.id}>
          <Link to={`/tickets/${ticket.id}`} className="flex items-center gap-3 rounded-lg border border-brand bg-brand-soft px-4 py-3">
            <StatusRing status={ticket.status} size={32} />
            <span className="min-w-0 flex-1">
              <span className="block text-[13px] text-link">{t("mine.news")}</span>
              <span className="block truncate font-semibold">{ticket.title}</span>
            </span>
            <ChevronRight className="size-5 shrink-0 text-link" aria-hidden />
          </Link>
        </li>
      ))}
    </ul>
  );
}

import { Button, Card, LoadFailed, Loading, Mono, Ring, cx, useKeepPlace, useLive } from "@rond/ui";
import { ChevronRight } from "lucide-react";
import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useSearchParams } from "react-router-dom";
import type { TicketList, TicketSummary } from "../contract";
import { joinPages } from "../tickets/list";
import { firstName } from "../tickets/names";
import { News, StatusRing, TicketLink } from "../tickets/parts";

type Mine = TicketList & { /** How many closed ones are not in it. */ older: number };
const MINE = "/api/tickets/mine";
const useMine = () => useLive<Mine>(MINE);
/** More than this only on request, except when there is news: the form next to it matters more. */
const FEW = 6;

function Report({ ticket }: { ticket: TicketSummary }) {
  const { t } = useTranslation();
  const name = ticket.assignee && firstName(ticket.assignee.name);
  return (
    <li className="border-t border-line first:border-t-0">
      <TicketLink ticket={ticket.id} className="-mx-2.5 flex flex-wrap items-center gap-x-3.5 rounded-md px-2.5 py-3 transition-colors hover:bg-surface-2">
        <StatusRing status={ticket.status} />
        <span className="min-w-22 flex-1 [overflow-wrap:anywhere]">
          <span className="line-clamp-2 leading-snug font-semibold">{ticket.title}</span>
          <span className="flex flex-wrap gap-x-3 text-small text-muted">
            <span className={cx(ticket.status === "waiting" && "font-semibold text-warn")}>{t(`mine.line.${ticket.status}`, { name })}</span>
            {ticket.unread && <News />}
          </span>
        </span>
        <Mono className="ml-auto text-muted">{ticket.id}</Mono>
      </TicketLink>
    </li>
  );
}

/** What this person reported, with a ring that closes as it gets done. */
export function MyReports() {
  const { t } = useTranslation();
  const { data, error, refresh } = useMine();
  // In the address, so whoever looks at an old report and goes back finds the list as it was.
  const [params, setParams] = useSearchParams();
  const all = params.get("mine") === "all";
  // The older ones only for who wants them: every open browser keeps asking for the short list.
  const everything = useLive<Mine>(all && data?.older ? `${MINE}?all=1` : null);
  // Until the answer is there, that can be the list of last time. So the short one, which is fresh, goes first.
  const tickets = joinPages(data?.tickets ?? [], everything.data?.tickets ?? []);
  const total = data ? data.tickets.length + data.older : 0;
  const shown = tickets.filter((ticket, i) => all || i < FEW || ticket.unread);
  const heading = useRef<HTMLHeadingElement>(null);
  const asked = useLocation().hash === "#mine";
  // Somebody comes back from a report. On a phone the list is below the form, out of sight.
  useEffect(() => {
    if (!asked || !data) return;
    // A moment later, because a page that just opened goes to its top first.
    requestAnimationFrame(() => {
      heading.current?.focus({ preventScroll: true });
      heading.current?.closest("section")!.scrollIntoView({ block: "nearest" });
    });
  }, [asked, !data]);
  return (
    <Card className="p-5 md:p-[22px]">
      <h2 ref={heading} tabIndex={-1} className="pb-2 text-lg leading-snug tracking-tight outline-none">
        {t("mine.title")}
      </h2>
      {!data ? (
        error ? (
          <LoadFailed onRetry={refresh} />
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
          {shown.length < total &&
            (everything.error ? (
              <LoadFailed onRetry={everything.refresh} />
            ) : (
              <Button variant="ghost" size="sm" className="-ml-3.5" loading={all} onClick={() => setParams({ mine: "all" }, { replace: true })}>
                {t("mine.all", { total })}
              </Button>
            ))}
        </>
      )}
    </Card>
  );
}

/** On a phone "My reports" is below the form: this says at the top that someone answered. */
export function Answered() {
  const { t } = useTranslation();
  const unread = useMine().data?.tickets.filter((ticket) => ticket.unread) ?? [];
  useKeepPlace();
  if (unread.length === 0) return null;
  return (
    <ul className="mb-5 space-y-2 lg:hidden">
      {unread.slice(0, 3).map((ticket) => (
        <li key={ticket.id}>
          <TicketLink ticket={ticket.id} className="flex items-center gap-3 rounded-lg border border-brand bg-brand-soft px-4 py-3">
            <StatusRing status={ticket.status} size={32} />
            <span className="min-w-0 flex-1">
              <span className="block text-small text-link">{t("mine.news")}</span>
              <span className="block truncate font-semibold">{ticket.title}</span>
            </span>
            <ChevronRight className="size-5 shrink-0 text-link" aria-hidden />
          </TicketLink>
        </li>
      ))}
    </ul>
  );
}

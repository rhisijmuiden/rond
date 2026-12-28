import { Alert, Card, LoadFailed, Loading, PageHeader, Pill, Ring, buttonClass, cx, useLive, useSession } from "@rond/ui";
import { X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router-dom";
import type { Person, TicketList, TicketSummary } from "../contract";
import { useSoftware } from "../software/parts";
import { useTake, type Outcome } from "../tickets/actions";
import { DoneList } from "../tickets/DoneList";
import { FILTERS, arrivals, isAbout, isOn, matching, type Filter } from "../tickets/list";
import { peopleIn, shortNames } from "../tickets/names";
import { Orbit } from "../tickets/Orbit";
import { TicketLink } from "../tickets/parts";
import { COLUMNS, TicketRow } from "../tickets/TicketRow";

/** The last tickets that came in while the page was open. */
function useArrivals(tickets: TicketSummary[] | undefined) {
  const known = useRef<Set<number> | null>(null);
  const [arrived, setArrived] = useState<TicketSummary[]>([]);
  useEffect(() => {
    if (!tickets) return;
    const fresh = arrivals(known.current, tickets);
    known.current = new Set([...(known.current ?? []), ...tickets.map((ticket) => ticket.id)]);
    if (fresh.length > 0) setArrived(fresh);
  }, [tickets]);
  return arrived;
}

function Empty({ what }: { what: Filter | "person" | "software" }) {
  const { t } = useTranslation();
  return (
    <div role="status" className="flex flex-col items-center gap-3 px-5 py-12 text-center">
      <Ring value={1} size={64} />
      <p className="font-semibold">{t(`tickets.empty.${what}`)}</p>
    </div>
  );
}

/** The open tickets, with the picture next to them. */
function OpenList({ tickets, filter, person, software }: { tickets: TicketSummary[]; filter: Filter; person: Person | undefined; /** The number of what they are about, or 0. */ software: number }) {
  const { t } = useTranslation();
  const { user } = useSession();
  const take = useTake();
  const arrived = useArrivals(tickets);
  const [outcome, setOutcome] = useState<(Outcome & { id: number; /** How the ticket was then. */ at: string }) | null>(null);
  const [pointed, setPointed] = useState<number | null>(null);
  const shown = software ? tickets.filter((ticket) => isAbout(ticket, software)) : person ? tickets.filter((ticket) => isOn(ticket, person.id)) : matching(tickets, filter, user!.id);
  const names = useMemo(() => shortNames(peopleIn(tickets)), [tickets]);

  const takenAt = useRef(-Infinity);
  const takeOne = async (ticket: TicketSummary) => {
    takenAt.current = performance.now();
    setOutcome({ ...(await take(ticket)), id: ticket.id, at: ticket.updatedAt });
  };
  /** The line about it comes above the list and pushes the rows down. Who presses twice would take or open another one. */
  const ignoreSecondPress = (e: MouseEvent) => {
    if (performance.now() - takenAt.current > 1_000) return;
    e.preventDefault();
    e.stopPropagation();
  };
  /** When the ticket has changed since, taking it did arrive and only the answer got lost. */
  const over = outcome?.tone === "bad" && !tickets.some(({ id, updatedAt }) => id === outcome.id && updatedAt === outcome.at);

  return (
    <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_380px] min-[87rem]:grid-cols-[minmax(0,1fr)_420px]">
      <div className="min-w-0">
        {outcome && !over && (
          // Far down in a long list nobody sees what is at the top, so it comes along.
          <Alert tone={outcome.tone} onClose={() => setOutcome(null)} className="sticky top-[calc(var(--standstill,0px)+0.75rem)] z-2 mb-4 shadow-float">
            <span>{outcome.text}</span>{" "}
            <TicketLink ticket={outcome.id} className="font-semibold whitespace-nowrap underline underline-offset-3">
              {t("tickets.view")}
            </TicketLink>
          </Alert>
        )}
        <Card className="@container overflow-hidden">
          {shown.length > 0 ? (
            <>
              <div aria-hidden className={cx("hidden border-b border-line px-[18px] py-3 text-xs font-semibold text-muted", COLUMNS)}>
                {(["report", "status", "who", "since"] as const).map((column) => (
                  <span key={column}>{t(`tickets.columns.${column}`)}</span>
                ))}
              </div>
              <ul onClickCapture={ignoreSecondPress}>
                {shown.map((ticket) => (
                  <TicketRow key={ticket.id} ticket={ticket} names={names} arrived={arrived.some(({ id }) => id === ticket.id)} onTake={() => takeOne(ticket)} onPoint={setPointed} />
                ))}
              </ul>
            </>
          ) : (
            <Empty what={software ? "software" : person ? "person" : filter} />
          )}
        </Card>
        <p aria-live="polite" className="sr-only">
          {/* A new element every time: the same words in the same element are not read aloud again. */}
          {arrived[0] && <span key={arrived[0].id}>{t("tickets.arrived", { count: arrived.length, title: arrived[0].title })}</span>}
        </p>
      </div>
      <div className="max-md:hidden xl:sticky xl:top-[calc(var(--standstill,0px)+1.5rem)]">
        <Orbit tickets={tickets} names={names} pointed={pointed} />
      </div>
    </div>
  );
}

/** What the tickets page shows is in its address, so a link and the back button work: ?show=free, ?who=3, ?software=3 or ?show=done&q=laptop. */
export function TicketsPage() {
  const { t } = useTranslation();
  const { user } = useSession();
  const [params, setParams] = useSearchParams();
  const { data, error, refresh } = useLive<TicketList>("/api/tickets");
  const show = params.get("show");
  const done = show === "done";
  const filter = FILTERS.find((f) => f === show) ?? "all";
  const software = Number(params.get("software")) || 0;
  const list = useSoftware(software > 0).data?.software;
  const about = list?.find((s) => s.id === software)?.name ?? t("software.this");
  const personId = software ? 0 : Number(params.get("who"));
  const people = data?.tickets.flatMap((ticket) => (ticket.assignee ? [ticket.assignee, ...ticket.helpers] : ticket.helpers));
  const person = personId ? (people?.find((p) => p.id === personId) ?? { id: personId, name: t("tickets.somebody") }) : undefined;
  const search = useCallback((q: string) => setParams(q ? { show: "done", q } : { show: "done" }, { replace: true }), [setParams]);

  return (
    <>
      <PageHeader
        title={t(done ? "tickets.doneTitle" : "tickets.title")}
        description={t(done ? "tickets.doneIntro" : "tickets.intro")}
        actions={
          <Link to="/" className={buttonClass("secondary")}>
            {t("tickets.new")}
          </Link>
        }
      />
      <div role="group" aria-label={t("tickets.filter")} className="mb-4 flex flex-wrap gap-2.5">
        {FILTERS.map((f) => (
          <Pill key={f} on={!done && !person && !software && filter === f} onClick={() => setParams(f === "all" ? {} : { show: f })}>
            {t(`tickets.filters.${f}`)} <span className="ml-0.5 font-normal tabular-nums">{data && matching(data.tickets, f, user!.id).length}</span>
          </Pill>
        ))}
        <Pill on={done} onClick={() => setParams({ show: "done" })}>
          {t("tickets.filters.done")}
        </Pill>
        {software > 0 && !done && (
          <Pill on aria-label={t("software.showAll", { name: about })} onClick={() => setParams({})} className="inline-flex items-center gap-1.5">
            <span>{t("software.about", { name: about })}</span>
            <X className="size-3.5 shrink-0" aria-hidden />
          </Pill>
        )}
        {person && (
          <Pill on aria-label={t("tickets.clearPerson", { name: person.name })} onClick={() => setParams({})} className="inline-flex items-center gap-1.5">
            <span>{person.name}</span>
            <X className="size-3.5 shrink-0" aria-hidden />
          </Pill>
        )}
      </div>
      {done ? (
        <DoneList query={params.get("q") ?? ""} onQuery={search} />
      ) : !data ? (
        error ? (
          <LoadFailed onRetry={refresh} />
        ) : (
          <Loading />
        )
      ) : (
        <OpenList tickets={data.tickets} filter={filter} person={person} software={software} />
      )}
    </>
  );
}

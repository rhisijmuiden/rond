import { Alert, Button, Card, Input, LoadFailed, Loading, get, useErrorText, useLive } from "@rond/ui";
import { Search } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TicketList, TicketSummary } from "../contract";
import { joinPages } from "./list";
import { peopleIn, shortNames } from "./names";
import { TicketRow } from "./TicketRow";

type Page = TicketList & { more: boolean };
const addressOf = (query: string, last?: TicketSummary) =>
  `/api/tickets/done?q=${encodeURIComponent(query)}${last ? `&before=${last.closedAt}&beforeId=${last.id}` : ""}`;

function Results({ query }: { query: string }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const { data, error, refresh } = useLive<Page>(addressOf(query));
  const [older, setOlder] = useState<Page | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const tickets: TicketSummary[] = useMemo(() => joinPages(data?.tickets ?? [], older?.tickets ?? []), [data, older]);
  const names = useMemo(() => shortNames(peopleIn(tickets)), [tickets]);
  if (!data) return error ? <LoadFailed onRetry={refresh} /> : <Loading />;

  const loadMore = async () => {
    setBusy(true);
    setProblem(null);
    try {
      const page = await get<Page>(addressOf(query, tickets.at(-1)));
      setOlder({ tickets: [...tickets, ...page.tickets], more: page.more });
      // On with the first one that came in, and not with the button that is below all of them now.
      requestAnimationFrame(() => document.getElementById(`ticket-${page.tickets[0]?.id}`)?.focus({ preventScroll: true }));
    } catch (e) {
      setProblem(errorText(e));
    }
    setBusy(false);
  };
  return (
    <>
      <Card className="@container overflow-hidden">
        {tickets.length > 0 ? (
          <ul>
            {tickets.map((ticket) => (
              <TicketRow key={ticket.id} ticket={ticket} names={names} />
            ))}
          </ul>
        ) : (
          <p role="status" className="px-5 py-12 text-center text-muted">
            {t(query ? "tickets.noMatch" : "tickets.noneDone")}
          </p>
        )}
      </Card>
      {problem && (
        <Alert tone="bad" className="mt-4">
          {problem}
        </Alert>
      )}
      {(older ?? data).more && (
        <p className="mt-4 text-center">
          <Button variant="secondary" loading={busy} onClick={() => void loadMore()}>
            {t("tickets.more")}
          </Button>
        </p>
      )}
    </>
  );
}

interface Props {
  /** What to look for, from the address of the page. */
  query: string;
  onQuery: (query: string) => void;
}

/** Apart from the list, so a key does not draw all those tickets again. */
function SearchBox({ query, onQuery }: Props) {
  const { t } = useTranslation();
  const [text, setText] = useState(query);
  const wanted = text.trim();
  useEffect(() => {
    if (wanted === query) return;
    const timer = setTimeout(() => onQuery(wanted), 300);
    return () => clearTimeout(timer);
  }, [wanted, query, onQuery]);
  return (
    <div className="relative mb-4 max-w-md">
      <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" aria-hidden />
      <Input type="search" aria-label={t("tickets.search")} placeholder={t("tickets.search")} value={text} onChange={(e) => setText(e.target.value)} className="pl-9" />
    </div>
  );
}

/** Everything that is done, last closed first. The search asks the server, so it finds old tickets too. */
export function DoneList(props: Props) {
  return (
    <>
      <SearchBox {...props} />
      <Results key={props.query} query={props.query} />
    </>
  );
}

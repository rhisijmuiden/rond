import { Avatar, Chip, Ring, cx, type Tone } from "@rond/ui";
import { Zap } from "lucide-react";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, type LinkProps } from "react-router-dom";
import type { Name, Person, Status, Ticket } from "../contract";
import { everyoneIn, shortNames } from "./names";

/** How far the ring is closed. */
const CLOSED: Record<Status, number> = { new: 0.06, busy: 0.5, waiting: 0.78, done: 1 };
const TONE: Record<Status, Tone> = { new: "neutral", busy: "info", waiting: "warn", done: "ok" };

export const StatusRing = ({ status, size }: { status: Status; size?: number }) => <Ring value={CLOSED[status]} size={size} />;

export function StatusChip({ status }: { status: Status }) {
  const { t } = useTranslation();
  return <Chip tone={TONE[status]}>{t(`status.${status}`)}</Chip>;
}

export function UrgentChip() {
  const { t } = useTranslation();
  return (
    <Chip tone="bad">
      <Zap className="-ml-0.5 size-3" aria-hidden />
      {t("status.urgent")}
    </Chip>
  );
}

/** Marks what someone has not seen yet. */
export function News() {
  const { t } = useTranslation();
  return (
    <span className="inline-flex items-center gap-1.5 font-semibold whitespace-nowrap text-link">
      <span className="size-2 rounded-full bg-brand" aria-hidden />
      {t("status.news")}
    </span>
  );
}

/** To a ticket. It remembers which list somebody came from, for the way back. */
export function TicketLink({ ticket, ...link }: Omit<LinkProps, "to" | "state"> & { ticket: number }) {
  const { pathname, search } = useLocation();
  return <Link {...link} to={`/tickets/${ticket}`} state={{ from: pathname + search }} />;
}

/** Names come in two languages; everyone reads their own. */
export function useNameOf() {
  const { i18n } = useTranslation();
  return (name: Name) => (i18n.language === "nl" ? name.nl : name.en);
}

/** What to call the people around one ticket, so two of them who are called Jan can be told apart. */
export function useNamesIn(ticket: Ticket) {
  return useMemo(() => shortNames(everyoneIn(ticket)), [ticket]);
}

/** "Sanne, Milan, Fenna en 4 anderen". */
export function useListOf() {
  const { t, i18n } = useTranslation();
  return (people: Person[]) => {
    const names = [...shortNames(people).values()];
    const shown = names.length > 4 ? [...names.slice(0, 3), t("who.others", { count: names.length - 3 })] : names;
    return new Intl.ListFormat(i18n.language, { type: "conjunction" }).format(shown);
  };
}

/** A few faces that overlap a little, and "+10" for who does not fit. Decorative: say who they are in text as well. */
export function Faces({ people, max = 4, className = "size-8 text-[0.6875rem]" }: { people: Person[]; max?: number; className?: string }) {
  const shown = people.length > max ? max - 1 : max;
  return (
    <span className="flex shrink-0 items-center gap-1" aria-hidden>
      <span className="flex -space-x-0.5">
        {people.slice(0, shown).map((p) => (
          <Avatar key={p.id} id={p.id} name={p.name} className={cx("ring-2 ring-surface", className)} />
        ))}
      </span>
      {people.length > shown && <span className="text-xs font-semibold text-muted">{`+${people.length - shown}`}</span>}
    </span>
  );
}

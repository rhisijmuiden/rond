import { useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { formatDateTime, formatMoment, formatSince } from "../dates";

/** The clock in minutes: everything that says how long ago something was moves along with it. */
const minute = () => Math.floor(Date.now() / 60_000);
const everyMinute = (tick: () => void) => {
  const timer = setInterval(tick, 5_000);
  return () => clearInterval(timer);
};

function Moment({ iso, format, className }: { iso: string; format: (iso: string, lang: string) => string; className?: string }) {
  const { i18n } = useTranslation();
  useSyncExternalStore(everyMinute, minute);
  return (
    <time dateTime={iso} title={formatDateTime(iso, i18n.language)} className={className}>
      {format(iso, i18n.language)}
    </time>
  );
}

/** How long it has been: "20 min". */
export const Since = (p: { iso: string; className?: string }) => <Moment {...p} format={formatSince} />;
/** When it was: "14:32", or "3 dec 14:32". */
export const At = (p: { iso: string; className?: string }) => <Moment {...p} format={formatMoment} />;

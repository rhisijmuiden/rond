import { useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { formatDateTime, formatMoment, formatSince } from "../dates";
import { watched } from "../watched";

const minute = () => Math.floor(Date.now() / 60_000);
/** The clock in minutes: everything that says how long ago something was moves along with it. */
const clock = watched(minute());
setInterval(() => clock.set(minute()), 5_000);

function Moment({ iso, format, className }: { iso: string; format: (iso: string, lang: string) => string; className?: string }) {
  const { i18n } = useTranslation();
  useSyncExternalStore(clock.watch, clock.get);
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

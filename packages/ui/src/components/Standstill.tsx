import { useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { standstill } from "../live";
import { takesRoom } from "../takesRoom";
import { Alert } from "./ui";

const room = takesRoom("--standstill");

/** Tells that the page is no longer kept up to date. It stays in sight, also for who is at the bottom of a long page. */
export function Standstill() {
  const { t } = useTranslation();
  const why = useSyncExternalStore(standstill.watch, standstill.get);
  if (!why) return null;
  return (
    <Alert ref={room} tone="warn" className="sticky top-0 z-10 rounded-none! px-4! shadow-card md:px-10! print:hidden">
      {t(`live.${why}`)}
    </Alert>
  );
}

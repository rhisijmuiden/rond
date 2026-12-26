import { useEffect, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { useErrorText } from "../errors";
import { dismiss, outcomes, type Outcome } from "../sending";
import { takesRoom } from "../takesRoom";
import { Alert } from "./ui";

/** Long enough to read it and to press the link. */
const SHOWN_FOR = 10_000;

function Line({ outcome }: { outcome: Outcome }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const { error, title, text, to, link } = outcome;
  const close = () => dismiss((o) => o === outcome);
  // Good news goes away by itself, but not while the phone is in a pocket.
  useEffect(() => {
    if (error) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const start = () => {
      clearTimeout(timer);
      if (!document.hidden) timer = setTimeout(close, SHOWN_FOR);
    };
    start();
    document.addEventListener("visibilitychange", start);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", start);
    };
  }, [outcome, error]);
  return (
    <Alert tone={error ? "bad" : "ok"} onClose={close} className="shadow-float">
      <span className="font-semibold">{t(text, { title })}</span> {!!error && errorText(error)}{" "}
      {to && (
        // Bad news stays until the form is there to say it.
        <Link to={to} onClick={error ? undefined : close} className="font-semibold underline underline-offset-3">
          {t(link!)}
        </Link>
      )}
    </Alert>
  );
}

const room = takesRoom("--outcomes", 24);

/** Tells somebody who walked on to another page how it ended with what they sent. Where a save bar is, it stands above that. */
export function Outcomes() {
  const lines = useSyncExternalStore(outcomes.watch, outcomes.get);
  if (lines.length === 0) return null;
  return (
    <div ref={room} className="sticky bottom-(--save-bar,0.75rem) z-10 mt-5 max-w-[680px] space-y-2 print:hidden">
      {lines.map((outcome) => (
        <Line key={outcome.form} outcome={outcome} />
      ))}
    </div>
  );
}

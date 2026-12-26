import { useTranslation } from "react-i18next";
import { weekdayName } from "../i18n";
import { parseCron, toCron } from "../weekly";
import { Button, Input, Mono, Pill } from "./ui";

const WEEK = [1, 2, 3, 4, 5, 6, 0]; // from Monday to Sunday

interface Props {
  label: string;
  /** A cron line. One that is more than days and a time is shown as it is and only changes when someone asks for it. */
  value: string;
  /** The line to start from when someone replaces such a line. */
  fallback: string;
  hint?: string;
  onChange: (line: string) => void;
}

/** Picks days of the week and a time. */
export function WeeklyPicker({ label, value, fallback, hint, onChange }: Props) {
  const { t, i18n } = useTranslation();
  const moment = parseCron(value);
  const toggle = (day: number) => {
    const { days, time } = moment!;
    onChange(toCron({ time, days: days.includes(day) ? days.filter((d) => d !== day) : [...days, day] }));
  };
  return (
    <fieldset className="min-w-0">
      <legend className="mb-1.5 font-semibold">{label}</legend>
      {moment ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <div className="grid min-w-[min(100%,15rem)] flex-1 grid-cols-[repeat(auto-fit,minmax(1.875rem,1fr))] gap-1">
            {WEEK.map((day) => (
              <Pill key={day} on={moment.days.includes(day)} aria-label={`${weekdayName(day, i18n.language, "short")}, ${weekdayName(day, i18n.language, "long")}`} className="px-0! text-center!" onClick={() => toggle(day)}>
                {weekdayName(day, i18n.language, "short")}
              </Pill>
            ))}
          </div>
          <div className="flex items-center gap-2.5">
            <span aria-hidden>{t("backup.at")}</span>
            {/* A half typed time is empty; the last whole one stays. */}
            <Input type="time" required aria-label={t("backup.time")} value={moment.time} onChange={(e) => e.target.value && onChange(toCron({ ...moment, time: e.target.value }))} className="h-10! w-auto!" />
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-3 rounded-md border border-line p-3.5">
          <div className="min-w-40 flex-1">
            <Mono className="break-all">{value}</Mono>
            <p className="mt-0.5 text-small text-muted">{t("backup.customMoment")}</p>
          </div>
          <Button size="sm" variant="secondary" onClick={() => onChange(fallback)}>
            {t("backup.pickMoment")}
          </Button>
        </div>
      )}
      <div aria-live="polite" className="mt-1.5 text-small">
        {moment?.days.length === 0 ? <p className="text-bad">{t("backup.pickDay")}</p> : hint && <p className="text-muted">{hint}</p>}
      </div>
    </fieldset>
  );
}

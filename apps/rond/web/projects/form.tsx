import { Alert, ApiError, Button, Dialog, Field, Input, intoSight, session, tell, useErrorText, useSaving } from "@rond/ui";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { Days, Project, ProjectRow } from "../../shared/projects/contract";
import { isDay, today } from "../../shared/projects/days";
import { change, keepLost, type Full, type Shelf, type Thing } from "./store";

/** The longest name of a project or a subtask, and the longest text about a project. */
export const NAME = 90;
export const ABOUT = 500;

interface FormProps<T extends Thing, F extends Full<T>> {
  title: string;
  /** On the button. */
  action?: string;
  /** Left out: it is about a project. */
  on?: Shelf<T, F>;
  /** It cannot be done any more, and why. What somebody typed stays, to read and to copy. */
  tooLate?: ReactNode;
  onClose: () => void;
  /** What to ask the server, or null when something is not right yet. That answers with the project, or null when nothing was changed. */
  work: () => (() => Promise<F | null>) | null;
  onDone?: (answer: F | null) => void;
  /** What it was about is gone, and so is this form in a moment. Without this a line on the page says so. */
  onLost?: (error: unknown) => void;
  children: ReactNode;
}
/** A dialog that saves one change: it closes when that worked, and says why when it did not. */
export function Form<T extends Thing = ProjectRow, F extends Full<T> = Full<T>>({ title, action, on, tooLate, onClose, work, onDone, onLost, children }: FormProps<T, F>) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const { busy, error, save } = useSaving({ title, text: "sending.notDone" });
  const submit = () => {
    const call = work();
    if (!call || busy || tooLate) return;
    void save(async () => {
      const me = session.get().user?.id;
      const lost = (error: unknown) => (onLost ? onLost(error) : tell({ form: `project.${title}`, title, text: "sending.notDone", error }));
      let answer: F | null;
      try {
        answer = await change<T, F, F | null>({ on, call });
      } catch (error) {
        keepLost(me, title, error);
        if (!(error instanceof ApiError && error.status === 404)) throw error;
        lost(error);
        return onClose();
      }
      onDone?.(answer);
      onClose();
    });
  };
  return (
    <Dialog
      title={title}
      busy={busy}
      onClose={onClose}
      onSubmit={submit}
      footer={
        <>
          <Button variant="secondary" disabled={busy} onClick={onClose}>{t(tooLate ? "common.close" : "common.cancel")}</Button>
          {!tooLate && <Button type="submit" loading={busy}>{action ?? t("common.save")}</Button>}
        </>
      }
    >
      <div className="space-y-5">
        {children}
        {tooLate ? <Alert ref={intoSight} tone="warn">{tooLate}</Alert> : !!error && <Alert ref={intoSight} tone="bad">{errorText(error)}</Alert>}
      </div>
    </Dialog>
  );
}

/** Two days, with in words which days those are: a date field shows them the way the computer is set. */
export function DayFields({ days, onDays, error }: { days: Days; onDays: (days: Days) => void; error: ReactNode }) {
  const { t, i18n } = useTranslation();
  const words = (day: string | null) => day && isDay(day) && new Intl.DateTimeFormat(i18n.language === "nl" ? "nl-NL" : "en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(Date.parse(day));
  const limits = { type: "date", min: "2000-01-01", max: "2099-12-31" };
  return (
    <div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(9.5rem,1fr))] gap-3">
        <Field label={t("projects.form.start")} hint={words(days.start)}>{(f) => <Input {...f} {...limits} value={days.start ?? ""} onChange={(e) => onDays({ ...days, start: e.target.value || null })} />}</Field>
        <Field label={t("projects.form.end")} hint={words(days.end)} error={error}>{(f) => <Input {...f} {...limits} value={days.end ?? ""} onChange={(e) => onDays({ ...days, end: e.target.value || null })} />}</Field>
      </div>
      {(days.start || days.end) && <Button variant="ghost" onClick={() => onDays({ start: null, end: null })} className="mt-1 -ml-4.5">{t("projects.form.noDays")}</Button>}
    </div>
  );
}

/** A last day is enough: then it begins today, or on that day when it is in the past. Gives the days, or the text that says what is wrong. */
export function checked({ start, end }: Days, now = today()): { days: Days; wrong: null } | { days: null; wrong: string } {
  const no = (wrong: string) => ({ days: null, wrong });
  if ([start, end].some((day) => day && !isDay(day))) return no("errors.days_invalid"); // somebody was still typing the year
  if (start && !end) return no("projects.form.needEnd");
  if (start && end && end < start) return no("projects.form.endFirst");
  return { days: { start: start ?? (end && (end < now ? end : now)), end }, wrong: null };
}
export const sameDays = (a: Days, b: Days) => a.start === b.start && a.end === b.end;

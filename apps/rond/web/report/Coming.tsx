import { cx } from "@rond/ui";
import { useTranslation } from "react-i18next";

/** The five steps from the plan. Move CURRENT along with every step that is released. */
const STEPS = ["foundation", "tickets", "mailbox", "projects", "software"] as const;
const CURRENT = 4;

const RADIUS = 44;
const STROKE = 12;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;
const PART = CIRCUMFERENCE / STEPS.length;
/** Leaves room for the round ends, so the parts read as pieces of one ring. */
const ARC = PART - STROKE - 5;

/** How far Rond itself is: a ring in five parts, with what is here now and what comes next. All five steps when there is room. */
export function Coming() {
  const { t } = useTranslation();
  return (
    <section className="on-dark @container mt-10 rounded-xl bg-ink p-5 text-white md:p-7">
      <div className="grid gap-x-10 gap-y-6 @min-[52.5rem]:grid-cols-[15rem_minmax(0,1fr)]">
        <div className="flex items-center gap-4">
          <svg viewBox="0 0 100 100" fill="none" strokeWidth={STROKE} strokeLinecap="round" aria-hidden className="size-[72px] shrink-0 -rotate-90">
            {STEPS.map((step, i) => (
              <circle key={step} cx="50" cy="50" r={RADIUS} strokeDasharray={`${ARC} ${CIRCUMFERENCE}`} strokeDashoffset={-(i * PART + (PART - ARC) / 2)} className={i <= CURRENT ? "stroke-accent" : "stroke-sidebar-fg/22"} />
            ))}
          </svg>
          <div>
            <h2 className="text-lg leading-snug tracking-tight">{t(CURRENT + 1 < STEPS.length ? "coming.title" : "coming.done")}</h2>
            <p className="text-small text-sidebar-fg">{t("coming.progress", { current: CURRENT + 1, total: STEPS.length })}</p>
          </div>
        </div>
        <ol className="grid gap-x-6 gap-y-4 @min-[23.75rem]:grid-cols-2 @min-[37.5rem]:grid-cols-5">
          {STEPS.map((step, i) => (
            <li key={step} aria-current={i === CURRENT ? "step" : undefined} className={cx("border-t-[3px] pt-2.5", i <= CURRENT ? "border-accent" : "border-sidebar-fg/22", (i < CURRENT || i > CURRENT + 1) && "@max-[37.5rem]:hidden")}>
              <h3 className="font-semibold">{t(`coming.steps.${step}.name`)}</h3>
              <p className="text-small text-sidebar-fg">{t(`coming.steps.${step}.text`)}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

import { Button, Ring, cx, takesRoom } from "@rond/ui";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Answer } from "./StillRight";

const room = takesRoom("--save-bar", 12);
/** Two taps on "Step 1 done" are one: the next step stands behind the same button. */
const TWICE = 400;

/** Where somebody goes on: the first step that is not done, and after the last one what comes below it. */
const goTo = (step: number, total: number) => {
  const place = document.getElementById(`step-${step || total}`)!;
  (step ? place : (place.parentElement!.nextElementSibling ?? place)).scrollIntoView({ behavior: "smooth" });
};
/** 0: all of them are done. */
export const nextOf = (done: ReadonlySet<number>, total: number) => Array.from({ length: total }, (_, i) => i + 1).find((step) => !done.has(step)) ?? 0;

/** How far somebody is in a how-to: a card at the side, and on a smaller screen a bar at the bottom. */
export function Progress({ steps, done, onDone, answer }: { /** Their names. */ steps: string[]; done: ReadonlySet<number>; onDone: (done: Iterable<number>) => void; answer: Answer }) {
  const { t } = useTranslation();
  const total = steps.length;
  const next = nextOf(done, total);
  const closed = answer.yes !== null;
  /** Until the first step was in sight, the button goes there. */
  const [seen, setSeen] = useState(done.size > 0);
  const last = useRef(-Infinity);
  useEffect(() => {
    if (seen) return;
    const observer = new IntersectionObserver(([first]) => (first!.isIntersecting || first!.boundingClientRect.top < 0) && setSeen(true), { rootMargin: "0px 0px -25% 0px" });
    observer.observe(document.getElementById("step-1")!);
    return () => observer.disconnect();
  }, [seen, steps]);

  const count = closed ? total : done.size;
  const asks = !closed && !next;
  const button = "max-[75rem]:min-h-12 min-[75rem]:w-full min-[75rem]:px-2";
  return (
    <section
      aria-label={t("handbook.steps.title")}
      className={cx(
        "border-line bg-surface min-[75rem]:sticky min-[75rem]:top-[calc(var(--standstill,0px)+1.5rem)] min-[75rem]:flex min-[75rem]:flex-col min-[75rem]:items-center min-[75rem]:gap-3.5 min-[75rem]:rounded-lg min-[75rem]:border min-[75rem]:px-3.5 min-[75rem]:pt-5.5 min-[75rem]:pb-4 min-[75rem]:text-center min-[75rem]:shadow-card print:hidden",
        "max-[75rem]:sticky max-[75rem]:bottom-0 max-[75rem]:z-10 max-[75rem]:-mx-4 max-[75rem]:-mb-7 max-[75rem]:flex max-[75rem]:flex-wrap max-[75rem]:items-center max-[75rem]:justify-end max-[75rem]:gap-3 max-[75rem]:border-t max-[75rem]:px-4 max-[75rem]:py-2.5 max-[75rem]:shadow-[0_-8px_24px_color-mix(in_srgb,transparent,var(--brand-ink)_12%)] md:max-[75rem]:-mx-10 md:max-[75rem]:-mb-10 md:max-[75rem]:px-10",
      )}
    >
      <div ref={room} aria-hidden className="pointer-events-none absolute inset-0 min-[75rem]:hidden" />
      <span aria-hidden className={cx("relative grid place-items-center", asks && "max-[75rem]:hidden")}>
        <Ring value={count / total} className="size-12 min-[75rem]:size-24" />
        <b className="absolute font-display text-sm leading-none tabular-nums min-[75rem]:text-xl">
          {`${count}/${total}`}
        </b>
      </span>
      <p role="status" className="min-w-0 flex-1 leading-snug max-[75rem]:min-w-24 min-[75rem]:w-full min-[75rem]:flex-none">
        <strong className="block font-semibold">{closed ? t("handbook.check.round") : asks ? t("handbook.check.howto.title") : done.size ? t("handbook.steps.done", { done: done.size, total }) : t("handbook.steps.count", { count: total })}</strong>
        {!asks && <span className="block text-small text-muted [overflow-wrap:anywhere] max-md:line-clamp-2">{closed ? t("handbook.steps.today") : steps[next - 1]!.replace(/[.:]$/, "")}</span>}
      </p>
      {closed ? (
        <Button
          key="again"
          variant="secondary"
          className={button}
          onClick={() => {
            answer.forget();
            onDone([]);
            goTo(1, total);
          }}
        >
          {t("handbook.steps.again")}
        </Button>
      ) : asks ? (
        <>
          <Button key="yes" loading={answer.busy} className={cx(button, "max-[75rem]:order-last")} onClick={answer.sayYes}>
            {t("handbook.check.howto.yes")}
          </Button>
          <Button key="no" variant="secondary" className={button} onClick={answer.open}>
            {t("handbook.check.howto.no")}
          </Button>
        </>
      ) : (
        <Button
          key="next"
          className={button}
          onClick={(e) => {
            if (e.timeStamp - last.current < TWICE) return;
            last.current = e.timeStamp;
            if (!seen) return goTo(1, total);
            const now = new Set(done).add(next);
            onDone(now);
            requestAnimationFrame(() => goTo(nextOf(now, total), total)); // what is done takes less room by then
          }}
        >
          {seen ? t("handbook.steps.next", { step: next }) : t("handbook.steps.start")}
        </Button>
      )}
    </section>
  );
}

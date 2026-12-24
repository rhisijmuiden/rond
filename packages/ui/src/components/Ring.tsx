import { cx } from "./ui";

const R = 19;
const LENGTH = 2 * Math.PI * R;

/** The ring of Rond: purple while something is under way, pink and closed when it is done. Decorative: say it in text too. */
export function Ring({ value, size = 44, className }: { /** 0 to 1 */ value: number; size?: number; className?: string }) {
  const done = value >= 1;
  return (
    <svg width={size} height={size} viewBox="0 0 44 44" fill="none" strokeWidth="5" aria-hidden className={cx("shrink-0 -rotate-90", className)}>
      <circle cx="22" cy="22" r={R} className="stroke-line" />
      {value > 0 && (
        <circle cx="22" cy="22" r={R} strokeLinecap="round" strokeDasharray={`${(LENGTH * Math.min(value, 1)).toFixed(1)} 200`} className={cx("ring-arc", done ? "stroke-accent" : "stroke-brand")} />
      )}
    </svg>
  );
}

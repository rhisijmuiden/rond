import { cx } from "./ui";

const TONES = 5;

export function initials(name: string) {
  const words = name.split("@")[0]!.split(/[\s._-]+/).filter(Boolean);
  const letters = words.length > 1 ? words[0]![0]! + words.at(-1)![0]! : (words[0] ?? "?").slice(0, 2);
  return letters.toUpperCase();
}

/** Initials in a circle. The colour follows the id, so a person looks the same everywhere. */
export function Avatar({ id, name, className }: { id: number; name: string; className?: string }) {
  return (
    <span aria-hidden className={cx("avatar inline-grid size-9 shrink-0 place-items-center rounded-full text-xs font-bold", `avatar-${id % TONES}`, className)}>
      {initials(name)}
    </span>
  );
}

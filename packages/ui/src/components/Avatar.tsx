import { UserRound } from "lucide-react";
import { cx } from "./ui";

const TONES = 5;

export function initials(name: string) {
  const words = name.split("@")[0]!.split(/[\s._-]+/).filter(Boolean);
  const letters = words.length > 1 ? words[0]![0]! + words.at(-1)![0]! : (words[0] ?? "?").slice(0, 2);
  return letters.toUpperCase();
}

/** Initials in a circle. The colour follows the id, so a person looks the same everywhere. No id is an account that is gone. */
export function Avatar({ id, name, className = "size-9 text-xs" }: { id: number | null; name: string; /** How large. */ className?: string }) {
  return (
    <span aria-hidden className={cx("avatar inline-grid shrink-0 place-items-center rounded-full font-bold", id !== null && `avatar-${id % TONES}`, className)}>
      {id === null ? <UserRound className="size-1/2" /> : initials(name)}
    </span>
  );
}

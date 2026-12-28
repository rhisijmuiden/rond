import { Field, Select, cx, useLive } from "@rond/ui";
import { AppWindow, ArrowUp, CalendarDays, ChartLine, FolderOpen, Globe, Mic, Radio, Server, Smartphone, Tv, UsersRound, Video, X, type LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { Person } from "../../shared/projects/contract";
import type { Icon, Proposal, ProposalKind, ProposalRow, Software, SoftwareName } from "../../shared/software/contract";
import type { Step } from "../projects/store";
import { SOFTWARE, vote } from "./ideas";

export const useSoftware = (on = true) => useLive<{ software: Software[] }>(on ? SOFTWARE : null);

export const PICTURES: Record<Icon, LucideIcon> = { app: AppWindow, tv: Tv, radio: Radio, microphone: Mic, camera: Video, phone: Smartphone, website: Globe, calendar: CalendarDays, chart: ChartLine, people: UsersRound, files: FolderOpen, server: Server };

/** A white picture on aubergine. */
export const Tile = ({ icon: Picture, className = "size-12" }: { icon: LucideIcon; className?: string }) => (
  <span aria-hidden className={cx("grid aspect-square shrink-0 place-items-center rounded-lg bg-ink text-white", className)}>
    <Picture className="size-1/2" strokeWidth={1.8} />
  </span>
);

/** What something is about. A long name goes on, on a line below it. */
export function SoftwareChip({ software: { name, icon }, className }: { software: SoftwareName; className?: string }) {
  const Picture = PICTURES[icon];
  return (
    <span className={cx("inline-flex max-w-full items-center gap-1.5 rounded-[6px] bg-surface-2 px-2.5 py-[3px] text-xs font-semibold text-fg [overflow-wrap:anywhere]", className)}>
      <Picture className="size-3.5 shrink-0" aria-hidden />
      <span className="min-w-0 hyphens-auto">{name}</span>
    </span>
  );
}

/** The same with a cross: what somebody reports is about this, until it is taken off. */
export function PickedSoftware({ software, disabled, onOff }: { software: SoftwareName; disabled?: boolean; onOff: () => void }) {
  const { t } = useTranslation();
  const Picture = PICTURES[software.icon];
  const off = t("software.notAbout", { name: software.name });
  return (
    <div className="@container">
      {/* With large letters the cross goes below the name, which then has the whole width. */}
      <p className="flex w-fit max-w-full items-center gap-2.5 rounded-md bg-brand-soft pl-3 font-semibold [overflow-wrap:anywhere] @max-[11rem]:flex-wrap @max-[11rem]:gap-y-0">
        <Picture className="size-5 shrink-0 text-link @max-[11rem]:mt-2" strokeWidth={1.8} aria-hidden />
        <span className="min-w-0 py-2 hyphens-auto @max-[11rem]:order-1 @max-[11rem]:basis-full @max-[11rem]:pt-0 @max-[11rem]:pr-3">{t("software.about", { name: software.name })}</span>
        <button type="button" disabled={disabled} onClick={onOff} aria-label={off} title={off} className="grid size-11 @max-[11rem]:ml-auto shrink-0 place-items-center rounded-md hover:bg-surface/60 disabled:opacity-50">
          <X className="size-4.5" aria-hidden />
        </button>
      </p>
    </div>
  );
}

/** What can be picked: all that is in use, and what it is about now even when that was put away. `list`: undefined until it is loaded. */
export function useChoices(now?: SoftwareName | null, on = true) {
  const list = useSoftware(on).data?.software.filter((s) => !s.archived);
  const choices: SoftwareName[] = [...(now && !list?.some((s) => s.id === now.id) ? [now] : []), ...(list ?? [])];
  return { list, choices };
}
export function SoftwareField({ choices, value, disabled, onPick }: { choices: SoftwareName[]; value: number | null; disabled?: boolean; onPick: (id: number | null) => void }) {
  const { t } = useTranslation();
  if (!choices.length) return null;
  return (
    <Field label={t("software.which")} optional>
      {(f) => (
        <Select {...f} disabled={disabled} value={value ?? ""} onChange={(e) => onPick(Number(e.target.value) || null)}>
          <option value="">{t("software.none")}</option>
          {choices.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </Select>
      )}
    </Field>
  );
}

/** "Idee van Noor". */
export function useBy() {
  const { t } = useTranslation();
  return ({ kind, author }: { kind: ProposalKind; author: Person | null }) => (author ? t(`ideas.by.${kind}`, { name: author.name }) : t(`ideas.byGone.${kind}`));
}

/** A vote shows at once, and a second press takes it back. Decided: only what came out of it. */
export function Votes({ proposal: p, run, className }: { proposal: ProposalRow; run: (step: Step<ProposalRow, Proposal>) => void; className?: string }) {
  const { t } = useTranslation();
  const plan = p.kind === "plan";
  const ways = plan ? (["up"] as const) : (["up", "down"] as const);
  const words = (way: "up" | "down") => t(plan ? "ideas.vote.first" : `ideas.vote.${way}`);
  if (!p.can.vote) return <p className={cx("text-small text-muted", className)}>{ways.map((way) => `${words(way)} ${p[way]}`).join(" · ")}</p>;
  return (
    <div role="group" aria-label={t("ideas.vote.on", { title: p.title })} className={cx("flex flex-wrap gap-1.5", className)}>
      {ways.map((way) => {
        const on = p.mine === way;
        return (
          <button key={way} type="button" aria-pressed={on} onClick={() => run(vote(p, on ? null : way))} className={cx("inline-flex min-h-11 touch-manipulation items-center gap-2 rounded-md border px-3.5 text-small font-semibold transition-colors", on ? "border-transparent bg-brand text-white hover:bg-brand-dark" : "border-line bg-surface hover:border-brand-light")}>
            {plan && <ArrowUp className="size-4.5" strokeWidth={1.8} aria-hidden />}
            <span>{words(way)}</span> <span className="whitespace-nowrap tabular-nums">{p[way]}</span>
          </button>
        );
      })}
    </div>
  );
}

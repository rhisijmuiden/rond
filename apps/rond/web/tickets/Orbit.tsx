import { cx } from "@rond/ui";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation } from "react-router-dom";
import type { TicketSummary } from "../contract";
import { PLOT, RADIUS, layoutOrbit, pointAt, type Dot, type Sector } from "./orbit";

/** Everything scales with the picture: 1 is a pixel when it is 440 wide. */
const at = ({ x, y }: { x: number; y: number }) => ({ left: `${(x / PLOT.width) * 100}%`, top: `${(y / PLOT.height) * 100}%` });
const size = (px: number) => `${(px / PLOT.width) * 100}cqw`;

const FILL = { new: "bg-white", busy: "bg-[color-mix(in_srgb,var(--brand-primary-light)_58%,white)]", waiting: "bg-(--brand-warning)" };
/** Dots glide to their new place, and jump up under the pointer. */
const DOT = "absolute grid forced-color-adjust-none -translate-1/2 place-items-center rounded-full border-2 font-bold [transition:left_.7s_var(--ease-ring),top_.7s_var(--ease-ring),scale_.2s]";

/** Where a click goes: the ticket itself, or the list of the person when several tickets share a dot. */
const linkOf = (dot: Dot, who: Sector["who"]) => (dot.tickets.length === 1 ? `/tickets/${dot.tickets[0]!.id}` : who === null ? "/tickets?show=free" : who === "others" ? "/tickets" : `/tickets?who=${who.id}`);

/** What a dot stands for, next to the pointer. Turns away from the edges of the picture. */
function Tip({ dot, name }: { dot: Dot; name: string }) {
  const { t } = useTranslation();
  const [ticket] = dot.tickets;
  const side = dot.x < PLOT.width * 0.3 ? "-translate-x-[15%]" : dot.x > PLOT.width * 0.7 ? "-translate-x-[85%]" : "-translate-x-1/2";
  const below = dot.y < PLOT.height * 0.3;
  return (
    <span style={at({ x: dot.x, y: dot.y + (below ? 24 : -24) })} className={cx("pointer-events-none absolute z-2 w-max max-w-60 rounded-md bg-white px-3 py-2 text-small leading-snug text-ink shadow-lg forced-colors:border", side, !below && "-translate-y-full")}>
      <strong className="line-clamp-2 font-semibold [overflow-wrap:anywhere]">{dot.tickets.length > 1 ? t("orbit.more", { count: dot.tickets.length }) : ticket!.title}</strong>
      <span className="block">
        {t(`status.${dot.status}`)}, {name}
      </span>
    </span>
  );
}

/**
 * "All around us": every open ticket circles the centre, and the closer it gets the closer it is to done. It shows
 * nothing that is not in the list, so it is only for the eye and the mouse: keyboards and screen readers skip it.
 */
export function Orbit({ tickets, names, pointed }: { tickets: TicketSummary[]; names: ReadonlyMap<number, string>; /** The ticket someone points at in the list. */ pointed: number | null }) {
  const { t } = useTranslation();
  const { size: diameter, sectors } = useMemo(() => layoutOrbit(tickets), [tickets]);
  const { pathname, search } = useLocation();
  const [over, setOver] = useState<string | null>(null);
  const nameOf = ({ who }: Sector) => (who === null ? t("who.nobodyYet") : who === "others" ? t("orbit.others") : names.get(who.id)!);
  const isOver = (dot: Dot) => dot.key === over || dot.tickets.some((ticket) => ticket.id === pointed);
  const tip = sectors.flatMap((sector) => sector.dots.map((dot) => ({ sector, dot }))).find(({ dot }) => dot.key === over);

  return (
    <section className="on-dark flex flex-col items-center gap-2 rounded-xl bg-ink px-2 pt-5 pb-4 text-white">
      <header className="w-full px-4">
        <h2 className="text-lg tracking-tight">{t("orbit.title")}</h2>
        <p className="text-small text-sidebar-fg">{t("orbit.intro")}</p>
        <p className="sr-only">{t("orbit.same")}</p>
      </header>
      <div aria-hidden className="@container w-full max-w-[440px]">
        <div className="relative w-full" style={{ aspectRatio: `${PLOT.width} / ${PLOT.height}` }}>
          <svg viewBox={`0 0 ${PLOT.width} ${PLOT.height}`} fill="none" className="absolute inset-0 size-full">
            <g className="stroke-sidebar-fg/30 forced-colors:stroke-[GrayText]">
              {Object.values(RADIUS).map((r) => (
                <circle key={r} cx={PLOT.x} cy={PLOT.y} r={r} />
              ))}
              {sectors.length > 1 &&
                sectors.map(({ key, from }) => {
                  const [a, b] = [pointAt(from, 46), pointAt(from, RADIUS.new)];
                  return <line key={key} x1={a.x} y1={a.y} x2={b.x} y2={b.y} />;
                })}
            </g>
            <circle cx={PLOT.x} cy={PLOT.y} r="42" strokeWidth="8" className="stroke-accent" />
          </svg>
          <span style={{ ...at(PLOT), fontSize: size(tickets.length > 99 ? 24 : 30) }} className="absolute -translate-1/2 font-display leading-none font-extrabold">
            {tickets.length}
          </span>
          {sectors.map((sector) => (
            <span key={sector.key} style={{ ...at(sector.label), maxWidth: size(sector.label.width), fontSize: size(13) }} className="absolute -translate-1/2 truncate font-semibold text-sidebar-fg transition-[left,top] duration-700 ease-ring">
              {nameOf(sector)}
            </span>
          ))}
          {sectors.flatMap((sector) =>
            sector.dots.map((dot) => {
              const many = dot.tickets.length > 1;
              return (
                <Link
                  key={dot.key}
                  to={linkOf(dot, sector.who)}
                  state={{ from: pathname + search }}
                  tabIndex={-1}
                  onPointerEnter={() => setOver(dot.key)}
                  onPointerLeave={() => setOver(null)}
                  style={{ ...at(dot), width: size(diameter), height: size(diameter), fontSize: size(diameter / 2.6) }}
                  className={cx(
                    DOT,
                    many ? "border-dashed border-sidebar-fg bg-ink text-white" : cx("border-ink text-ink", FILL[dot.status]),
                    dot.urgent && "ring-3 ring-accent",
                    isOver(dot) && "z-1 scale-125",
                  )}
                >
                  {many ? `+${dot.tickets.length}` : String(dot.tickets[0]!.id).slice(-2)}
                </Link>
              );
            }),
          )}
          {tip && <Tip dot={tip.dot} name={nameOf(tip.sector)} />}
        </div>
      </div>
      <ul className="flex flex-wrap justify-center gap-x-3.5 gap-y-1 text-xs text-sidebar-fg" aria-hidden>
        {(["new", "busy", "waiting"] as const).map((status) => (
          <li key={status} className="flex items-center gap-1.5">
            <span className={cx("size-[11px] rounded-full border-ink forced-color-adjust-none forced-colors:border", FILL[status])} />
            {t(`status.${status}`)}
          </li>
        ))}
        <li className="flex items-center gap-1.5">
          <span className="size-[11px] rounded-full ring-3 ring-accent ring-inset forced-color-adjust-none" />
          {t("status.urgent")}
        </li>
      </ul>
    </section>
  );
}

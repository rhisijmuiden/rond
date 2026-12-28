import { Button, Card, IconButton, LoadFailed, Loading, More, PageHeader, Ring, hasRole, useSession } from "@rond/ui";
import { ExternalLink, Pencil } from "lucide-react";
import { Fragment, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import type { Software } from "../../shared/software/contract";
import { SMALL } from "../projects/parts";
import { Faces, useListOf } from "../tickets/parts";
import { PICTURES, Tile, useSoftware } from "./parts";
import { SoftwareDialog } from "./SoftwareDialog";

const STAT = "block rounded-md py-3 pr-5";
/** How many there are, and for who may read them the way to get there. */
function Stat({ count, words, name, to }: { count: number; words: string; name: string; to?: string }) {
  const inside = (
    <>
      <span className="block text-lg leading-snug font-bold tabular-nums">{count}</span>
      <span className="block text-small text-muted group-hover:text-fg group-hover:underline">{words}<span className="sr-only">: {name}</span></span>
    </>
  );
  return to ? <Link to={to} className={`group ${STAT}`}>{inside}</Link> : <p className={STAT}>{inside}</p>;
}

function One({ software: s, staff, onEdit }: { software: Software; staff: boolean; onEdit: () => void }) {
  const { t } = useTranslation();
  const listOf = useListOf();
  return (
    <li className="@container flex flex-col rounded-lg border border-line bg-surface p-5 shadow-card [overflow-wrap:anywhere] md:p-[22px]">
      <div className="mb-4 flex flex-1 items-start gap-3.5 @max-[15rem]:flex-wrap">
        <Tile icon={PICTURES[s.icon]} />
        <div className="min-w-0 flex-1 @max-[15rem]:basis-full">
          <h2 className="text-lg leading-snug tracking-tight hyphens-auto">
            {s.url ? (
              <a href={s.url} target="_blank" rel="noopener noreferrer" className="inline-flex max-w-full items-baseline gap-1.5 rounded-sm hover:underline">
                {/* An address as name breaks after a dot, and not in the middle of a word. */}
                <span className="min-w-0">{s.name.split(/(?<=\.)/).map((part, i) => <Fragment key={i}>{i > 0 && <wbr />}{part}</Fragment>)}</span>
                <ExternalLink className="size-3.5 shrink-0 text-muted" aria-hidden />
                <span className="sr-only"> ({t("software.newTab")})</span>
              </a>
            ) : (
              s.name
            )}
          </h2>
          {s.about && <p className="text-small text-muted">{s.about}</p>}
        </div>
        {staff && <IconButton label={t("software.editOne", { name: s.name })} onClick={onEdit} className="-mt-1.5 -mr-2.5 -ml-4"><Pencil className="size-4" aria-hidden /></IconButton>}
      </div>
      <div className="flex flex-wrap items-center gap-x-1 border-y border-line">
        <Stat count={s.bugs} words={t("software.bugs", { count: s.bugs })} name={s.name} to={staff ? `/tickets?software=${s.id}` : undefined} />
        <Stat count={s.ideas} words={t("software.ideas", { count: s.ideas })} name={s.name} to={`/say?software=${s.id}`} />
        {s.goesTo.length > 0 && (
          <span title={t("report.goesTo", { names: listOf(s.goesTo) })} className="ml-auto flex">
            <Faces people={s.goesTo} max={3} className="size-7 text-[0.6875rem]" />
            <span className="sr-only">{t("report.goesTo", { names: listOf(s.goesTo) })}</span>
          </span>
        )}
      </div>
      <div className="flex flex-wrap gap-2.5 pt-4">
        <Link to={`/?software=${s.id}`} className={SMALL}><span>{t("software.report")}<span className="sr-only">: {s.name}</span></span></Link>
        <Link to={`/say?software=${s.id}&new=idea`} state={{ here: true }} className={SMALL}><span>{t("ideas.make.idea")}<span className="sr-only">: {s.name}</span></span></Link>
      </div>
    </li>
  );
}

/** For everybody: what there is, and the way to a bug report or an idea about it. Staff keep the list. */
export function SoftwarePage() {
  const { t } = useTranslation();
  const { user } = useSession();
  const staff = hasRole(user, "staff");
  const { data, error, refresh } = useSoftware();
  const [open, setOpen] = useState<number | "new" | null>(null);
  const inUse = data?.software.filter((s) => !s.archived) ?? [];
  const old = data?.software.filter((s) => s.archived) ?? [];
  const editing = data?.software.find((s) => s.id === open) ?? null;
  const add = staff && <Button onClick={() => setOpen("new")}>{t("software.add")}</Button>;
  return (
    <>
      <PageHeader title={t("software.title")} description={t("software.intro")} actions={inUse.length > 0 && add} />
      {!data ? (
        error ? <LoadFailed onRetry={refresh} /> : <Loading />
      ) : inUse.length ? (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,19rem),1fr))] gap-5">{inUse.map((s) => <One key={s.id} software={s} staff={staff} onEdit={() => setOpen(s.id)} />)}</ul>
      ) : (
        <Card className="flex flex-col items-center gap-4 px-5 py-12 text-center">
          <Ring value={0.06} size={64} />
          <p className="max-w-prose font-semibold">{t(staff ? "software.emptyStaff" : "software.empty")}</p>
          {add || <Link to="/" className={SMALL}>{t("software.toReport")}</Link>}
        </Card>
      )}
      {old.length > 0 && (
        <More title={t("software.old", { count: old.length })} className="mt-6 max-w-xl bg-surface">
          <ul className="divide-y divide-line">
            {old.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-3 py-1">
                <span className="min-w-0 font-semibold">{s.name}</span>
                <IconButton label={t("software.editOne", { name: s.name })} onClick={() => setOpen(s.id)}><Pencil className="size-4" aria-hidden /></IconButton>
              </li>
            ))}
          </ul>
        </More>
      )}
      {(open === "new" || editing) && <SoftwareDialog key={open} software={editing} onClose={() => setOpen(null)} />}
    </>
  );
}

import { Button, cx } from "@rond/ui";
import { useTranslation } from "react-i18next";
import type { ProjectRow, Subtask } from "../../shared/projects/contract";
import { StatusRing } from "../tickets/parts";
import { Circle, Face, KindChip, When } from "./parts";
import { isSaved } from "./rows";

/** Round, as in the sketch. With a ticket behind it: the ring of that ticket, which is closed in the ticket itself. */
function Done({ subtask: s, onTick }: { subtask: Subtask; onTick?: (done: boolean) => void }) {
  const { t } = useTranslation();
  const mark = s.ticket ? <StatusRing status={s.ticket.status} size={20} /> : <Circle done={s.done} still={!onTick} />;
  const place = "-ml-3 grid size-11 shrink-0 place-items-center rounded-md";
  if (s.ticket || !onTick) return <span className={place}>{mark}{(s.ticket || s.done) && <span className="sr-only">{t(`status.${s.ticket?.status ?? "done"}`)}: </span>}</span>;
  return <button type="button" aria-pressed={s.done} aria-label={t("projects.subtask.tick", { name: s.name })} onClick={() => onTick(!s.done)} className={place}>{mark}</button>;
}

export interface SubtaskActions {
  /** All of these are left out for who may only read. */
  onTick?: (subtask: Subtask, done: boolean) => void;
  onOpen?: (subtask: Subtask) => void;
  onTake?: (subtask: Subtask) => void;
}

/**
 * The subtasks of a project. The circle ticks one off and the name opens it: when the whole row ticks, a thumb that
 * scrolls does it by accident. In the project itself (`full`) there is a second line: who, and by when.
 */
export function Subtasks({ project, full, onTick, onOpen, onTake }: { project: ProjectRow; full?: boolean } & SubtaskActions) {
  const { t } = useTranslation();
  return (
    <ul className="border-line">
      {project.subtasks.map((s) => {
        const name = cx("min-w-0 flex-1 py-2.5 text-left text-small [overflow-wrap:anywhere] hyphens-auto");
        const words = (
          <>
            <span className={cx("block", s.done && "text-muted line-through")}>{s.name}</span>
            {full && (s.person || !s.done) && <span className="block text-muted">{s.person ? s.person.name : t("projects.subtask.nobody")}{s.end && !s.done && <> · <When end={s.end} /></>}</span>}
          </>
        );
        return (
          <li key={s.id} className="flex min-h-11 items-center gap-2 border-t border-line">
            <Done subtask={s} onTick={onTick && isSaved(s) ? (done) => onTick(s, done) : undefined} />
            {onOpen && isSaved(s) ? <button type="button" onClick={() => onOpen(s)} className={cx(name, "-ml-2 rounded-sm hover:underline")}>{words}</button> : <span className={cx(name, "-ml-2")}>{words}</span>}
            {/* Most of them are ordinary tasks: on a narrow card, or with large letters, that goes without saying. */}
            <span className={cx("flex", s.kind === "task" && (full ? "@max-[17rem]:hidden" : "@max-[20rem]:hidden"))}><KindChip kind={s.kind} /></span>
            {full && onTake && isSaved(s) && !s.person && !s.done && !s.ticket ? (
              <Button size="sm" variant="secondary" aria-label={t("projects.subtask.takeOne", { name: s.name })} onClick={() => onTake(s)}>{t("projects.subtask.take")}</Button>
            ) : (
              <span aria-hidden={full || undefined} className={cx("flex", full && "@max-[17rem]:hidden")}><Face person={s.person} done={s.done} /></span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

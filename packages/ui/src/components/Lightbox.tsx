import { ChevronLeft, ChevronRight, ExternalLink, X } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useModal } from "./Dialog";
import { cx } from "./ui";

export interface Picture {
  src: string;
  name: string;
}

const BUTTON = "grid size-11 shrink-0 place-items-center rounded-md transition-colors hover:bg-white/12";

/** Pictures as large as the window allows, one at a time. The arrow keys turn the page, Escape closes. Render it only while it is open. */
export function Lightbox({ pictures, start, onClose }: { pictures: Picture[]; start: number; onClose: () => void }) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDialogElement>(null);
  const [index, setIndex] = useState(start);
  useModal(ref);
  const picture = pictures[index]!;
  const many = pictures.length > 1;
  const turn = (by: number) => setIndex((index + by + pictures.length) % pictures.length);
  return (
    <dialog
      ref={ref}
      aria-label={picture.name}
      tabIndex={-1}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onKeyDown={(e) => many && (e.key === "ArrowLeft" ? turn(-1) : e.key === "ArrowRight" && turn(1))}
      className="dialog on-dark m-0 h-dvh max-h-none w-dvw max-w-none bg-ink text-white outline-none"
    >
      <div className="flex h-full flex-col">
        <div className="flex items-center gap-1 px-4 py-2.5">
          <p className="mr-auto min-w-0 truncate font-semibold" aria-live="polite">
            {picture.name}
            {many && <span className="ml-3 font-normal text-sidebar-fg">{t("pictures.count", { place: index + 1, total: pictures.length })}</span>}
          </p>
          <a href={picture.src} target="_blank" rel="noreferrer" aria-label={t("pictures.open")} title={t("pictures.open")} className={BUTTON}>
            <ExternalLink className="size-5" aria-hidden />
          </a>
          <button type="button" data-autofocus onClick={onClose} aria-label={t("common.close")} title={t("common.close")} className={BUTTON}>
            <X className="size-5" aria-hidden />
          </button>
        </div>
        <div onClick={(e) => e.target === e.currentTarget && onClose()} className={cx("grid min-h-0 flex-1 items-center gap-1 px-2 pb-4", many ? "grid-cols-[auto_minmax(0,1fr)_auto]" : "grid-cols-1")}>
          {many && (
            <button type="button" onClick={() => turn(-1)} aria-label={t("pictures.previous")} className={BUTTON}>
              <ChevronLeft className="size-6" aria-hidden />
            </button>
          )}
          <img src={picture.src} alt={picture.name} className="mx-auto max-h-full min-h-0 max-w-full rounded-md bg-white object-contain" />
          {many && (
            <button type="button" onClick={() => turn(1)} aria-label={t("pictures.next")} className={BUTTON}>
              <ChevronRight className="size-6" aria-hidden />
            </button>
          )}
        </div>
      </div>
    </dialog>
  );
}

import { ChevronLeft, ChevronRight, ExternalLink, Loader2, X } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useModal } from "./Dialog";
import { cx } from "./ui";

export interface Picture {
  src: string;
  /** Stands there until the large one is in, in the same place. */
  small: string;
  width: number;
  height: number;
  name: string;
}

const BUTTON = "grid size-11 shrink-0 place-items-center rounded-md transition-colors hover:bg-white/12";
const PICTURE = "row-start-1 mx-auto max-h-full max-w-full rounded-md object-contain";

/** Pictures as large as the window allows, one at a time. The arrow keys turn the page, Escape closes. Render it only while it is open. */
export function Lightbox({ pictures, start, onClose }: { pictures: Picture[]; start: number; onClose: () => void }) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDialogElement>(null);
  const [index, setIndex] = useState(start);
  /** The large ones that are in. They stay on the page, or going back to one would fetch it again. */
  const [loaded, setLoaded] = useState<string[]>([]);
  const [failed, setFailed] = useState("");
  useModal(ref);
  const picture = pictures[index]!;
  const there = loaded.includes(picture.src);
  const many = pictures.length > 1;
  const middle = many ? "col-start-2" : "col-start-1";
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
          <p className="mr-auto flex min-w-0 gap-3 font-semibold" aria-live="polite">
            <span className="truncate">{picture.name}</span>
            {many && <span className="shrink-0 font-normal text-sidebar-fg">{t("pictures.count", { place: index + 1, total: pictures.length })}</span>}
          </p>
          <a href={picture.src} target="_blank" rel="noreferrer" aria-label={t("pictures.open")} title={t("pictures.open")} className={BUTTON}>
            <ExternalLink className="size-5" aria-hidden />
          </a>
          <button type="button" data-autofocus onClick={onClose} aria-label={t("common.close")} title={t("common.close")} className={BUTTON}>
            <X className="size-5" aria-hidden />
          </button>
        </div>
        <div onClick={(e) => e.target === e.currentTarget && onClose()} className={cx("grid min-h-0 flex-1 grid-rows-1 items-center gap-1 px-2 pb-4", many ? "grid-cols-[auto_minmax(0,1fr)_auto]" : "grid-cols-1")}>
          {many && (
            <button type="button" onClick={() => turn(-1)} aria-label={t("pictures.previous")} className={BUTTON}>
              <ChevronLeft className="size-6" aria-hidden />
            </button>
          )}
          {!there && <img key={picture.small} src={picture.small} alt="" style={{ width: picture.width, height: picture.height }} className={cx(PICTURE, middle)} />}
          {!there && failed !== picture.src && (
            <span className={cx("z-1 row-start-1 mx-auto rounded-full bg-ink/80 p-3 transition-opacity delay-300 starting:opacity-0", middle)}>
              <Loader2 className="size-6 animate-spin" aria-hidden />
            </span>
          )}
          {pictures
            .filter((p) => p === picture || loaded.includes(p.src))
            .map((p) => (
              <img key={p.src} src={p.src} alt={p.name} hidden={p !== picture} onLoad={() => setLoaded([...loaded, p.src])} onError={() => setFailed(p.src)} className={cx(PICTURE, middle, there ? "bg-white" : "opacity-0")} />
            ))}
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

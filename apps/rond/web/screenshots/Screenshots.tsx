import { Alert, Lightbox, Ring, cx } from "@rond/ui";
import { Camera, ImagePlus, RotateCw, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { pictureUrl } from "./Gallery";
import { MAX_SCREENSHOTS, isImage, type Uploads } from "./useUploads";

/** While a dialog is open, what happens behind it stays as it is. */
const dialogOpen = () => document.querySelector("dialog[open]") !== null;

/** Pictures can be pasted and dropped anywhere on the page, so nobody has to aim. Tells whether something is being dragged. */
function useDropAndPaste(add: (files: File[]) => void) {
  const [dragging, setDragging] = useState(false);
  const latest = useRef(add);
  latest.current = add;
  useEffect(() => {
    const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes("Files");
    const over = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault(); // without this the browser leaves the page to show the file
      setDragging(!dialogOpen());
    };
    const leave = (e: DragEvent) => !e.relatedTarget && setDragging(false);
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      setDragging(false);
      if (!dialogOpen()) latest.current([...e.dataTransfer!.files]);
    };
    const paste = (e: ClipboardEvent) => {
      const files = [...(e.clipboardData?.files ?? [])].filter(isImage);
      // Text copied from a document often comes with a picture of itself: then the text is what is meant.
      if (files.length === 0 || e.clipboardData?.types.includes("text/plain") || dialogOpen()) return;
      e.preventDefault();
      latest.current(files);
    };
    window.addEventListener("dragover", over);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    window.addEventListener("paste", paste);
    return () => {
      window.removeEventListener("dragover", over);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
      window.removeEventListener("paste", paste);
    };
  }, []);
  return dragging;
}

/** A button that opens the file picker, or the camera of a phone. */
function Pick({ onFiles, capture, className, children }: { onFiles: (files: File[]) => void; capture?: boolean; className?: string; children: ReactNode }) {
  return (
    <label className={cx("cursor-pointer rounded-md transition-colors hover:bg-brand-soft has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-(--ui-focus)", className)}>
      {children}
      <input
        type="file"
        accept="image/*"
        multiple={!capture}
        capture={capture ? "environment" : undefined}
        className="sr-only"
        onChange={(e) => {
          onFiles([...(e.target.files ?? [])]);
          e.target.value = ""; // so the same file can be picked again
        }}
      />
    </label>
  );
}

const TILE = "relative size-24 overflow-hidden rounded-md border bg-surface-2";
const CORNER = "absolute top-1 right-1 grid size-7 place-items-center rounded-full bg-ink/85 text-white transition-colors hover:bg-ink";

/** Adds screenshots to a report or a reply: pick, take a photo, drop or paste. What was added shows as small pictures. */
export function Screenshots({ uploads, compact }: { uploads: Uploads; /** One line instead of a large area. */ compact?: boolean }) {
  const { t } = useTranslation();
  const { saved, pending, problem, add, retry, cancel, remove } = uploads;
  const dragging = useDropAndPaste(add);
  const [open, setOpen] = useState<number | null>(null);
  const failed = pending.find((u) => u.error);
  const message = failed ? `${failed.file.name}: ${failed.error}` : problem;
  const full = saved.length + pending.length >= MAX_SCREENSHOTS;
  return (
    <div role="group" aria-label={t("screenshots.add")}>
      {saved.length + pending.length > 0 && (
        <ul aria-label={t("screenshots.added")} className="mb-3 flex flex-wrap gap-2.5">
          {saved.map((a, i) => (
            <li key={a.id} className={cx(TILE, "border-line")}>
              <button type="button" onClick={() => setOpen(i)} aria-label={t("screenshots.enlarge", { name: a.name })} className="block size-full cursor-zoom-in focus-visible:-outline-offset-3">
                <img src={pictureUrl(a)} alt="" className="size-full object-cover object-top" />
              </button>
              <button type="button" onClick={() => remove(a)} aria-label={t("screenshots.remove", { name: a.name })} className={CORNER}>
                <X className="size-4" aria-hidden />
              </button>
            </li>
          ))}
          {pending.map((u) => (
            <li key={u.key} className={cx(TILE, "grid place-items-center", u.error ? "border-bad" : "border-line")}>
              {u.error ? (
                <button type="button" onClick={() => retry(u)} aria-label={t("screenshots.retry", { name: u.file.name })} title={t("screenshots.retry", { name: u.file.name })} className="grid size-full place-items-center text-bad focus-visible:-outline-offset-3">
                  <RotateCw className="size-6" aria-hidden />
                </button>
              ) : (
                <>
                  <Ring value={Math.max(0.06, u.part * 0.98)} />
                  <span role="status" className="sr-only">
                    {t("screenshots.sending", { name: u.file.name })}
                  </span>
                </>
              )}
              <button type="button" onClick={() => cancel(u)} aria-label={t("screenshots.remove", { name: u.file.name })} className={CORNER}>
                <X className="size-4" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
      {message && (
        <Alert tone="bad" className="mb-3">
          {message}
        </Alert>
      )}
      {!full && (
        <div className={cx("flex gap-2", dragging && "rounded-md bg-brand-soft")}>
          <Pick onFiles={add} className={cx("flex flex-1 items-center gap-3 border-[1.5px] border-dashed pointer-coarse:hidden", dragging ? "border-brand" : "border-brand-light", compact ? "min-h-11 px-3" : "min-h-16 p-3.5")}>
            <ImagePlus className={cx("shrink-0 text-link", compact ? "size-5" : "size-6")} strokeWidth={1.8} aria-hidden />
            <span>
              <span className="block font-semibold">{t(dragging ? "screenshots.drop" : "screenshots.add")}</span>
              {!compact && <span className="block text-[13px] text-muted">{t("screenshots.how")}</span>}
            </span>
          </Pick>
          {([false, true] as const).map((capture) => {
            const Icon = capture ? Camera : ImagePlus;
            return (
              <Pick key={String(capture)} onFiles={add} capture={capture} className="hidden min-h-12 flex-1 items-center justify-center gap-2 border border-line bg-surface px-2 font-semibold pointer-coarse:flex">
                <Icon className="size-5 shrink-0 text-link" strokeWidth={1.8} aria-hidden />
                {t(capture ? "screenshots.photo" : "screenshots.choose")}
              </Pick>
            );
          })}
        </div>
      )}
      {open !== null && <Lightbox pictures={saved.map((a) => ({ src: pictureUrl(a), name: a.name }))} start={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

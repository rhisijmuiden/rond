import { Alert, Lightbox, MAX_PICTURES, Ring, UnreadableImage, cx, intoSight, isImage, isInFront, useErrorText, type Sending } from "@rond/ui";
import { Camera, ImagePlus, RotateCw, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import type { Attachment } from "../contract";
import { pictureUrl, smallUrl } from "./Gallery";

/** Pictures can be pasted and dropped anywhere on the page, so nobody has to aim. Tells whether something is being dragged. */
function useDropAndPaste(place: RefObject<HTMLElement | null>, add: (files: File[]) => void) {
  const [dragging, setDragging] = useState(false);
  const latest = useRef(add);
  latest.current = add;
  useEffect(() => {
    /** What is being dragged when it comes from this page, such as a large picture. A browser makes a file of that too. */
    let ours: Node | null = null;
    const start = (e: DragEvent) => (ours = e.target as Node);
    const end = () => (ours = null);
    const hasFiles = (e: DragEvent) => !ours?.isConnected && e.dataTransfer?.types.includes("Files");
    const over = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault(); // without this the browser leaves the page to show the file
      setDragging(isInFront(place.current!));
    };
    const leave = (e: DragEvent) => !e.relatedTarget && setDragging(false);
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      setDragging(false);
      if (isInFront(place.current!)) latest.current([...e.dataTransfer!.files]);
    };
    const paste = (e: ClipboardEvent) => {
      const files = [...(e.clipboardData?.files ?? [])].filter(isImage);
      // Text copied from a document often comes with a picture of itself: then the text is what is meant.
      if (files.length === 0 || e.clipboardData?.types.includes("text/plain") || !isInFront(place.current!)) return;
      e.preventDefault();
      latest.current(files);
    };
    window.addEventListener("dragstart", start);
    window.addEventListener("dragend", end);
    window.addEventListener("dragover", over);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    window.addEventListener("paste", paste);
    return () => {
      window.removeEventListener("dragstart", start);
      window.removeEventListener("dragend", end);
      window.removeEventListener("dragover", over);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
      window.removeEventListener("paste", paste);
    };
  }, []);
  return dragging;
}

/** A button that opens the file picker, or the camera of a phone. */
function Pick({ onOpen, onFiles, capture, disabled, className, children }: { onOpen: () => void; onFiles: (files: File[]) => void; capture?: boolean; disabled: boolean; className?: string; children: ReactNode }) {
  return (
    <label className={cx("relative rounded-md transition-colors has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-(--ui-focus)", disabled ? "opacity-50" : "cursor-pointer hover:bg-brand-soft", className)}>
      {children}
      <input
        type="file"
        disabled={disabled}
        accept="image/*"
        multiple={!capture}
        capture={capture ? "environment" : undefined}
        className="sr-only"
        onClick={onOpen}
        onChange={(e) => {
          onFiles([...(e.target.files ?? [])]);
          e.target.value = ""; // so the same file can be picked again
        }}
      />
    </label>
  );
}

const TILE = "relative size-24 overflow-hidden rounded-md border bg-surface-2";
const CORNER = "absolute top-1 right-1 grid size-7 place-items-center rounded-full bg-ink/85 text-white transition-colors hover:bg-ink disabled:opacity-50";

type WithPictures = Pick<Sending<{ attachments: Attachment[] }, unknown>, "draft" | "uploads" | "remark" | "phase" | "willAdd" | "add" | "retry" | "cancel" | "remove">;

/** Adds screenshots to a report or a reply: pick, take a photo, drop or paste. What was added shows as small pictures. */
export function Screenshots({ form, compact }: { form: WithPictures; /** One line instead of a large area. */ compact?: boolean }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const { uploads, remark, willAdd, add, retry, cancel, remove } = form;
  const saved = form.draft.attachments;
  const locked = form.phase === "message";
  const root = useRef<HTMLDivElement>(null);
  const pasted = (files: File[]) => {
    add(files);
    requestAnimationFrame(() => intoSight(root.current)); // in a low window it is below the box that somebody is typing in
  };
  const dragging = useDropAndPaste(root, pasted) && !locked;
  const [open, setOpen] = useState<number | null>(null);
  if (open !== null && !saved[open]) setOpen(null); // sent while somebody looked at it
  const failed = uploads.find((u) => u.error);
  const problem = failed
    ? `${failed.file.name}: ${failed.error instanceof UnreadableImage ? t("screenshots.unreadable") : errorText(failed.error)}`
    : remark && remark !== "gif" && t(remark === "tooMany" ? "screenshots.tooMany" : "screenshots.onlyImages", { max: MAX_PICTURES });
  const full = saved.length + uploads.length >= MAX_PICTURES;
  return (
    <div ref={root} role="group" aria-label={t("screenshots.add")}>
      {saved.length + uploads.length > 0 && (
        <ul aria-label={t("screenshots.added")} className="mb-3 flex flex-wrap gap-2.5">
          {saved.map((a, i) => (
            <li key={a.id} className={cx(TILE, "border-line")}>
              <button type="button" onClick={() => setOpen(i)} aria-label={t("screenshots.enlarge", { name: a.name })} className="block size-full cursor-zoom-in focus-visible:-outline-offset-3">
                <img src={smallUrl(a)} alt="" draggable={false} className="size-full object-cover object-top" />
              </button>
              <button type="button" disabled={locked} onClick={() => remove(a)} aria-label={t("screenshots.remove", { name: a.name })} className={CORNER}>
                <X className="size-4" aria-hidden />
              </button>
            </li>
          ))}
          {uploads.map((u) => (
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
      {problem && (
        <Alert tone="bad" className="mb-3">
          {problem}
        </Alert>
      )}
      {remark === "gif" && (
        <p role="status" className="mb-3 text-small text-muted">
          {t("screenshots.gif")}
        </p>
      )}
      {!full && (
        <div className="flex flex-wrap gap-2">
          <Pick onOpen={willAdd} onFiles={add} disabled={locked} className={cx("flex flex-1 items-center gap-3 border-[1.5px] border-dashed pointer-coarse:hidden", dragging ? "border-brand bg-brand-soft" : "border-brand-light", compact ? "min-h-11 px-3" : "min-h-16 p-3.5")}>
            <ImagePlus className={cx("shrink-0 text-link", compact ? "size-5" : "size-6")} strokeWidth={1.8} aria-hidden />
            <span>
              <span className="block font-semibold">{t(dragging ? "screenshots.drop" : "screenshots.add")}</span>
              {!compact && <span className="block text-small text-muted">{t("screenshots.how")}</span>}
            </span>
          </Pick>
          {([false, true] as const).map((capture) => {
            const Icon = capture ? Camera : ImagePlus;
            return (
              <Pick key={String(capture)} onOpen={willAdd} onFiles={add} capture={capture} disabled={locked} className={cx("hidden min-h-12 min-w-fit flex-1 items-center justify-center gap-1.5 border px-1.5 font-semibold pointer-coarse:flex", dragging ? "border-brand bg-brand-soft" : "border-line bg-surface")}>
                <Icon className="size-5 shrink-0 text-link" strokeWidth={1.8} aria-hidden />
                {t(capture ? "screenshots.photo" : "screenshots.choose")}
              </Pick>
            );
          })}
        </div>
      )}
      {open !== null && <Lightbox pictures={saved.map((a) => ({ ...a, src: pictureUrl(a), small: smallUrl(a) }))} start={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

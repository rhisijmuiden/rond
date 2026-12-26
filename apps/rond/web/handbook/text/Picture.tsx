import { Button, Field, IconButton, Input, UnreadableImage, useErrorText } from "@rond/ui";
import type { Editor } from "@tiptap/core";
import { Loader2, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { LIMITS } from "../../../shared/handbook/format";
import type { Upload } from "./pictures";
import { cursorAt } from "./places";

/** A picture in the editor: where it is, and whether somebody clicked on it. */
export interface Shown {
  dom: HTMLElement;
  at(): number;
  alt: string;
  selected: boolean;
  waiting: string | null;
}

/** What stands on a picture while it is on its way, and below it while it is selected. */
export function PictureTools({ editor, shown: { dom, at, alt, selected }, locked, upload, onRetry }: { editor: Editor; shown: Shown; locked: boolean; /** Only while it is not in yet. */ upload: Upload | undefined; onRetry(): void }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const { view } = editor;
  const leaveOut = () => {
    view.dispatch(view.state.tr.delete(at(), at() + 1));
    if (!matchMedia("(pointer: coarse)").matches) view.focus();
  };
  if (upload) {
    return (
      <div data-tools role={upload.error ? "alert" : "status"} className="flex min-h-32 flex-col items-center justify-center gap-3 rounded-md border border-line p-4 text-center text-sm">
        {upload.error ? (
          <>
            <p>{upload.error instanceof UnreadableImage ? t("screenshots.unreadable") : errorText(upload.error)}</p>
            <div className="flex flex-wrap justify-center gap-2">
              <Button size="sm" onClick={onRetry}>
                {t("common.retry")}
              </Button>
              <Button variant="secondary" size="sm" onClick={leaveOut}>
                {t("articleText.leaveOut")}
              </Button>
            </div>
          </>
        ) : (
          <>
            <Loader2 className="size-6 animate-spin text-link" aria-hidden />
            <p className="text-muted">{t("screenshots.sending", { name: upload.file.name })}</p>
          </>
        )}
      </div>
    );
  }
  if (!selected || locked) return null;
  return (
    // Over the text below it, so nothing moves. While the field has the focus, the picture itself cannot be dragged: Firefox selects no words in it otherwise.
    <div data-tools onFocus={() => (dom.draggable = false)} onBlur={() => (dom.draggable = true)} className="absolute inset-x-0 top-full z-1 mt-2 flex items-start gap-1 rounded-md border border-line bg-surface p-3 pr-1 text-sm shadow-float">
      <Field label={t("articleText.description")} hint={t("articleText.descriptionHint")} className="flex-1">
        {(control) => (
          <Input
            {...control}
            value={alt}
            maxLength={LIMITS.alt}
            onChange={(e) => view.dispatch(view.state.tr.setNodeAttribute(at(), "alt", e.target.value).setMeta("addToHistory", false))}
            onKeyDown={(e) => {
              if (e.key !== "Enter" && e.key !== "Escape") return;
              e.preventDefault();
              view.dispatch(cursorAt(view.state.tr, at() + 1).scrollIntoView());
              view.focus();
            }}
          />
        )}
      </Field>
      <IconButton label={t("articleText.leaveOut")} onClick={leaveOut}>
        <X className="size-5" aria-hidden />
      </IconButton>
    </div>
  );
}

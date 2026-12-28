import { Lightbox, cx } from "@rond/ui";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { Attachment } from "../contract";

/** What it takes to show a picture. */
export type Shown = Pick<Attachment, "id" | "name" | "width" | "height">;
export const pictureUrl = ({ id }: Pick<Shown, "id">) => `/api/attachments/${id}`;
/** The version for a tile. */
export const smallUrl = (attachment: Pick<Shown, "id">) => `${pictureUrl(attachment)}/small`;

/** Small pictures that open large. `big`: the first one is as wide as there is room, because that is what it is about. */
export function Gallery({ attachments, big, className }: { attachments: Shown[]; big?: boolean; className?: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState<number | null>(null);
  return (
    <>
      <ul className={cx("flex flex-wrap gap-2.5", className)}>
        {attachments.map((a, i) => (
          <li key={a.id} className={cx(big && i === 0 && "w-full")}>
            <button type="button" onClick={() => setOpen(i)} aria-label={t("screenshots.enlarge", { name: a.name })} className="block cursor-zoom-in overflow-hidden rounded-md border border-line transition-colors hover:border-brand-light">
              {big && i === 0 ? (
                <img src={pictureUrl(a)} alt="" width={a.width} height={a.height} draggable={false} className="block h-auto max-h-80 w-auto max-w-full bg-surface-2" />
              ) : (
                <img src={smallUrl(a)} alt="" width={a.width} height={a.height} loading="lazy" draggable={false} className="block h-28 w-auto max-w-[min(14rem,100cqw)] min-w-14 bg-surface-2 object-cover object-top" />
              )}
            </button>
          </li>
        ))}
      </ul>
      {open !== null && <Lightbox pictures={attachments.map((a) => ({ ...a, src: pictureUrl(a), small: smallUrl(a) }))} start={open} onClose={() => setOpen(null)} />}
    </>
  );
}

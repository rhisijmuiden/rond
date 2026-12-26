import { Lightbox, cx } from "@rond/ui";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { Attachment } from "../contract";

export const pictureUrl = ({ id }: Attachment) => `/api/attachments/${id}`;
/** The version for a tile. */
export const smallUrl = (attachment: Attachment) => `${pictureUrl(attachment)}/small`;

/** Small pictures that open large. */
export function Gallery({ attachments, className }: { attachments: Attachment[]; className?: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState<number | null>(null);
  return (
    <>
      <ul className={cx("flex flex-wrap gap-2.5", className)}>
        {attachments.map((a, i) => (
          <li key={a.id}>
            <button type="button" onClick={() => setOpen(i)} aria-label={t("screenshots.enlarge", { name: a.name })} className="block cursor-zoom-in overflow-hidden rounded-md border border-line transition-colors hover:border-brand-light">
              <img src={smallUrl(a)} alt="" width={a.width} height={a.height} loading="lazy" draggable={false} className="block h-28 w-auto max-w-[min(14rem,100cqw)] min-w-14 bg-surface-2 object-cover object-top" />
            </button>
          </li>
        ))}
      </ul>
      {open !== null && <Lightbox pictures={attachments.map((a) => ({ ...a, src: pictureUrl(a), small: smallUrl(a) }))} start={open} onClose={() => setOpen(null)} />}
    </>
  );
}

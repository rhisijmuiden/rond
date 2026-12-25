import { Lightbox, cx } from "@rond/ui";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { Attachment } from "../contract";

export const pictureUrl = ({ id }: Attachment) => `/api/attachments/${id}`;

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
              <img src={pictureUrl(a)} alt="" width={a.width} height={a.height} loading="lazy" className="block h-28 w-auto max-w-56 bg-surface-2 object-cover object-top" />
            </button>
          </li>
        ))}
      </ul>
      {open !== null && <Lightbox pictures={attachments.map((a) => ({ src: pictureUrl(a), name: a.name }))} start={open} onClose={() => setOpen(null)} />}
    </>
  );
}

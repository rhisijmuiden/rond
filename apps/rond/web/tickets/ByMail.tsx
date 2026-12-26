import { cx, formatBytes, formatMoment } from "@rond/ui";
import { FileDown, Mail } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { ByMail, MailFile } from "../contract";

/** Longer than Rond takes to look twice: then the mail waited somewhere, and the moment at the top says nothing about when it was sent. */
const LATE = 10 * 60_000;

/** Next to the name. */
export function MailMark({ mail, at }: { mail: ByMail; /** When it became a ticket or a message. */ at: string }) {
  const { t, i18n } = useTranslation();
  const late = Date.parse(at) - Date.parse(mail.at) > LATE;
  return (
    <span className="basis-full text-small text-muted @min-[460px]:basis-auto">
      <Mail className="mr-1 inline size-3.5 align-[-2px]" aria-hidden />
      {late ? t("ticket.byMailAt", { time: formatMoment(mail.at, i18n.language) }) : t("ticket.byMail")}
    </span>
  );
}

/** Not to be looked at here, only to download. */
export function Files({ files, className }: { files: MailFile[]; className?: string }) {
  const { t } = useTranslation();
  return (
    <ul aria-label={t("ticket.files")} className={cx("grid justify-items-start gap-2", className)}>
      {files.map(({ id, name, size }) => (
        <li key={id} className="max-w-full">
          <a href={`/api/attachments/${id}`} download={name} className="flex min-h-11 items-center gap-2.5 rounded-md border border-line px-3 py-2 transition-colors hover:border-brand-light">
            <FileDown className="size-4 shrink-0 text-muted" aria-hidden />
            <span className="min-w-0 [overflow-wrap:anywhere]">
              <span className="font-semibold">{name}</span> <span className="text-small whitespace-nowrap text-muted">{formatBytes(size)}</span>
            </span>
          </a>
        </li>
      ))}
    </ul>
  );
}

/** What somebody misses when they only read it here. */
export function MailNotes({ mail: { leftOut = [], small, cut, takenInBy } }: { mail: ByMail }) {
  const { t, i18n } = useTranslation();
  const listOf = (names: string[]) => new Intl.ListFormat(i18n.language, { type: "conjunction" }).format(names);
  const notes = [
    takenInBy !== undefined && t("ticket.takenInBy", { name: takenInBy?.name ?? t("who.somebody") }),
    ...(["kind", "size", "count", "link", "failed"] as const).map((why) => {
      const names = leftOut.filter((file) => file.why === why && file.name).map((file) => file.name);
      return names.length > 0 && t(`ticket.leftOut.${why}`, { names: listOf(names) });
    }),
    leftOut.some((file) => !file.name) && t("ticket.leftOut.unknown"),
    small && t("ticket.leftOut.small", { count: small }),
    cut && t("ticket.cut"),
  ].filter((note) => !!note);
  if (notes.length === 0) return null;
  return (
    <ul className="mt-3.5 space-y-1 border-t border-line pt-3 text-small [overflow-wrap:anywhere] text-muted">
      {notes.map((note) => (
        <li key={String(note)}>{note}</li>
      ))}
    </ul>
  );
}

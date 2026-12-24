import { useTranslation } from "react-i18next";
import { baseVersion, changesByKind, type ChangeKind } from "../changelog";
import { releases } from "../changelogData";
import { Card, Chip, PageHeader, type Tone } from "../components/ui";
import { currentLanguage, formatDate } from "../i18n";
import { useSession } from "../session";

const KIND_TONE: Record<ChangeKind, Tone> = { added: "ok", changed: "brand", improved: "info", fixed: "warn", removed: "bad" };

export function ChangelogPage() {
  const { t } = useTranslation();
  const { info } = useSession();
  const lang = currentLanguage();
  const current = info && baseVersion(info.version);
  return (
    <>
      <PageHeader title={t("changelog.title")} description={t("changelog.intro")} />
      <ol className="max-w-3xl space-y-5">
        {releases.map((r) => (
          <li key={r.version}>
            <Card className="p-5 md:p-[22px]">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                <h2 className="text-xl tracking-tight">{t("changelog.version", { version: r.version })}</h2>
                {r.version === current && <Chip tone="brand">{t("changelog.yours")}</Chip>}
                {r.date ? <span className="text-[13px] text-muted">{formatDate(r.date, lang)}</span> : <Chip tone="warn">{t("changelog.inTest")}</Chip>}
              </div>
              {r.summary && <p className="mt-2 max-w-prose">{r.summary[lang]}</p>}
              {changesByKind(r.changes).map((g) => (
                <section key={g.kind} className="mt-4 grid gap-x-4 gap-y-2 border-t border-line pt-4 md:grid-cols-[7rem_minmax(0,1fr)]">
                  <h3>
                    <Chip tone={KIND_TONE[g.kind]}>{t(`changelog.kinds.${g.kind}`)}</Chip>
                  </h3>
                  <ul className="space-y-1.5">
                    {g.changes.map((c, i) => (
                      <li key={`${c.feature}-${i}`}>{c[lang]}</li>
                    ))}
                  </ul>
                </section>
              ))}
            </Card>
          </li>
        ))}
      </ol>
    </>
  );
}

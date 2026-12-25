import { Alert, Button, Card, Dialog, Field, Input, LoadFailed, Loading, Ring, Select, Textarea, buttonClass, post, refreshLive, useDraft, useErrorText, useLive } from "@rond/ui";
import { useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import type { Attachment, Category, Person } from "../contract";
import { Screenshots } from "../screenshots/Screenshots";
import { useUploads } from "../screenshots/useUploads";
import { Faces, useListOf, useNameOf } from "../tickets/parts";

interface Draft {
  categoryId: number | null;
  title: string;
  body: string;
  attachments: Attachment[];
}
const EMPTY: Draft = { categoryId: null, title: "", body: "", attachments: [] };
const MAX = { title: 120, body: 5000 };

interface Sent {
  id: number;
  goesTo: Person[];
}

function SentDialog({ sent, onClose }: { sent: Sent; onClose: () => void }) {
  const { t } = useTranslation();
  const listOf = useListOf();
  return (
    <Dialog
      title={t("report.sent.title")}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("common.close")}
          </Button>
          <Link to={`/tickets/${sent.id}`} data-autofocus className={buttonClass()}>
            {t("report.sent.view")}
          </Link>
        </>
      }
    >
      <div className="flex items-center gap-5 pb-2">
        <Ring value={0.06} size={84} />
        <div className="min-w-0 space-y-1.5">
          <p className="font-semibold">{t("report.sent.text", { id: sent.id, names: listOf(sent.goesTo) })}</p>
          <p className="text-muted">{t("report.sent.next")}</p>
        </div>
      </div>
    </Dialog>
  );
}

/** Three fields and a picture: that is all it takes to report something. */
export function ReportForm() {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const nameOf = useNameOf();
  const listOf = useListOf();
  const { data, error, refresh } = useLive<{ categories: Category[] }>("/api/categories");
  const [draft, change, clear] = useDraft<Draft>("report", EMPTY);
  const uploads = useUploads(draft.attachments, (attachments) => change({ attachments }));
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [sent, setSent] = useState<Sent | null>(null);
  const form = useRef<HTMLFormElement>(null);

  if (!data)
    return (
      <Card className="p-5 md:p-[22px]">{error ? <LoadFailed onRetry={() => void refresh()} /> : <Loading />}</Card>
    );
  const category = data.categories.find((c) => c.id === draft.categoryId);
  const title = draft.title.trim();
  const body = draft.body.trim();
  const tooLong = (text: string, max: number) => text.length > max && t("report.tooLong", { length: text.length, max });
  const wrong = {
    category: !category && t("report.needCategory"),
    title: title.length < 3 ? t("report.needTitle") : tooLong(title, MAX.title),
    body: !body ? t("report.needBody") : tooLong(body, MAX.body),
  };

  const send = async (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    setProblem(null);
    if (wrong.category || wrong.title || wrong.body) {
      requestAnimationFrame(() => form.current?.querySelector<HTMLElement>("[aria-invalid]")?.focus());
      return;
    }
    setBusy(true);
    try {
      const attachments = await uploads.settled();
      if (!attachments) return setProblem(t("screenshots.failed"));
      setSent(await post<Sent>("/api/tickets", { categoryId: category!.id, title, body, attachmentIds: attachments.map((a) => a.id) }));
      clear();
      setTried(false);
      void refreshLive("/api/tickets");
    } catch (err) {
      setProblem(errorText(err));
      void refresh(); // a category may just have been archived
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="p-5 md:p-[22px]">
      <form ref={form} onSubmit={(e) => void send(e)} noValidate className="space-y-[18px]">
        <Field label={t("report.category")} error={tried && wrong.category}>
          {(f) => (
            <Select {...f} disabled={busy} value={category?.id ?? ""} onChange={(e) => change({ categoryId: Number(e.target.value) })}>
              <option value="" disabled>
                {t("report.pick")}
              </option>
              {data.categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {nameOf(c.name)}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label={t("report.line")} error={tried && wrong.title}>
          {(f) => <Input {...f} readOnly={busy} autoComplete="off" value={draft.title} placeholder={t("report.linePlaceholder")} onChange={(e) => change({ title: e.target.value })} />}
        </Field>
        <Field label={t("report.question")} error={tried && wrong.body}>
          {(f) => <Textarea {...f} readOnly={busy} value={draft.body} placeholder={t("report.questionPlaceholder")} onChange={(e) => change({ body: e.target.value })} />}
        </Field>
        <Screenshots uploads={uploads} />
        {problem && <Alert tone="bad">{problem}</Alert>}
        <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-4">
          <p aria-live="polite" className="flex min-h-11 min-w-0 flex-1 basis-56 items-center gap-2.5 text-[13px] text-muted">
            {category ? (
              <>
                <Faces people={category.goesTo} />
                <span className="min-w-0 [overflow-wrap:anywhere]">{t("report.goesTo", { names: listOf(category.goesTo) })}</span>
              </>
            ) : (
              t("report.goesToHint")
            )}
          </p>
          <Button type="submit" loading={busy} className="ml-auto max-sm:w-full">
            {t("report.send")}
          </Button>
        </div>
      </form>
      {sent && <SentDialog sent={sent} onClose={() => setSent(null)} />}
    </Card>
  );
}

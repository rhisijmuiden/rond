import { Alert, Button, Card, Dialog, Field, Input, LoadFailed, Loading, Reason, Ring, Select, Textarea, buttonClass, intoSight, post, refreshLive, useKeepPlace, useLive, useSending } from "@rond/ui";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router-dom";
import type { SoftwareName } from "../../shared/software/contract";
import type { Attachment, Category, Person, TicketList, TicketSummary } from "../contract";
import { Screenshots } from "../screenshots/Screenshots";
import { pictures } from "../screenshots/pictures";
import { SOFTWARE } from "../software/ideas";
import { PickedSoftware, useSoftware } from "../software/parts";
import { catchUp } from "../tickets/actions";
import { Faces, useListOf, useNameOf } from "../tickets/parts";

interface Draft {
  categoryId: number | null;
  /** All of it, so it is on the page before the list is. */
  software: SoftwareName | null;
  title: string;
  body: string;
  attachments: Attachment[];
  /** What Send was pressed for, and the newest report there was by then. */
  tried: { what: string; after: number } | null;
}
const EMPTY: Draft = { categoryId: null, software: null, title: "", body: "", attachments: [], tried: null };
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
          <Link to={`/tickets/${sent.id}`} onClick={onClose} data-autofocus className={buttonClass()}>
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
  const { data, error, refresh } = useLive<{ categories: Category[]; mailbox: string | null }>("/api/categories");
  const mine = useLive<TicketList>("/api/tickets/mine"); // an answer to one of them is shown above the form
  const [waited, setWaited] = useState(false);
  useKeepPlace(); // on a phone somebody can be at the list below it
  // Without that wait the form would jump down a moment later. But not for longer: with bad reception people want to report something as well.
  useEffect(() => {
    if (!data) return;
    const timer = setTimeout(() => setWaited(true), 1000);
    return () => clearTimeout(timer);
  }, [!data]);

  if (data && (mine.data || mine.error || waited)) return <Fields categories={data.categories} mailbox={data.mailbox} mine={mine.data?.tickets} />;
  return <Card className="p-5 md:p-[22px]">{error ? <LoadFailed onRetry={refresh} /> : <Loading />}</Card>;
}

/** `?software=3`: somebody comes from the page with the software. What they were typing stays; what it is about and who gets it are filled in. */
function useAsked(categories: Category[], change: (values: Partial<Draft>) => void) {
  const [params, setParams] = useSearchParams();
  const asked = params.get("software");
  const { data, error } = useSoftware(asked !== null);
  const ready = !!data || !!error;
  useEffect(() => {
    if (asked === null || !ready) return;
    const one = data?.software.find((s) => String(s.id) === asked && !s.archived);
    if (one) change({ software: { id: one.id, name: one.name, icon: one.icon }, ...(categories.some((c) => c.id === one.categoryId) && { categoryId: one.categoryId }) });
    // Only once: whoever takes it off does not get it back.
    setParams((now) => (now.delete("software"), now), { replace: true });
  }, [asked, ready]);
}

/** Apart from the waiting above: only once the form is on the page can it say itself that a report was not sent. */
function Fields({ categories, mailbox, mine }: { categories: Category[]; /** Where people can mail instead, while that works. */ mailbox: string | null; mine: TicketSummary[] | undefined }) {
  const { t } = useTranslation();
  const nameOf = useNameOf();
  const listOf = useListOf();
  const report = useSending<Draft, Sent>("report", EMPTY, pictures);
  const { draft, change, phase, sent } = report;
  const [tried, setTried] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  /** This one is in, and only the answer got lost. */
  const [found, setFound] = useState<Sent | null>(null);

  useAsked(categories, change);

  const category = categories.find((c) => c.id === draft.categoryId);
  // As the server keeps it (`oneLine` in @rond/platform), or a report whose answer got lost is not found back below.
  const title = draft.title.replace(/\p{Bidi_Control}/gu, "").replace(/[\s\p{Cc}]+/gu, " ").trim();
  const body = draft.body.trim();
  const tooLong = (text: string, max: number) => text.length > max && t("report.tooLong", { length: text.length, max });
  const wrong = {
    category: !category && t("report.needCategory"),
    title: title.length < 3 ? t("report.needTitle") : tooLong(title, MAX.title),
    body: !body ? t("report.needBody") : tooLong(body, MAX.body),
  };
  // How many pictures, because one that is still on its way when Send is pressed has no name yet.
  const what = JSON.stringify([draft.categoryId, draft.software?.id, title, body, draft.attachments.length + report.uploads.length]);
  const { tried: last } = draft;
  const arrived = report.error && last?.what === what ? mine?.find((r) => r.id > last.after && r.title === title) : undefined;
  useEffect(() => {
    if (!arrived) return;
    setFound({ id: arrived.id, goesTo: category?.goesTo ?? [] });
    report.callOff();
    change(EMPTY);
  }, [arrived?.id]);

  const send = (e: FormEvent) => {
    e.preventDefault();
    const incomplete = !!(wrong.category || wrong.title || wrong.body);
    setTried(incomplete);
    if (incomplete) {
      requestAnimationFrame(() => form.current?.querySelector<HTMLElement>("[aria-invalid]")?.focus());
      return;
    }
    // While that list is not there, nobody can tell which one is new.
    change({ tried: mine ? { what, after: Math.max(0, ...mine.map((r) => r.id)) } : null });
    void report.send({
      post: (attachmentIds) => post<Sent>("/api/tickets", { categoryId: category!.id, title, body, attachmentIds, ...(draft.software && { softwareId: draft.software.id }) }).catch(catchUp),
      onSent: () => void Promise.all([refreshLive("/api/tickets"), refreshLive(SOFTWARE)]),
      outcome: ({ id }) => ({ text: "report.sent.short", to: `/tickets/${id}`, link: "report.sent.view" }),
      title,
      page: "/",
      failed: { text: "report.notSent", link: "report.back" },
    });
  };

  return (
    <Card className="p-5 md:p-[22px]">
      <form ref={form} onSubmit={send} noValidate className="space-y-[18px]">
        {draft.software && <PickedSoftware software={draft.software} disabled={!!phase} onOff={() => change({ software: null })} />}
        <Field label={t("report.category")} error={tried && wrong.category}>
          {(f) => (
            <Select {...f} disabled={!!phase} value={category?.id ?? ""} onChange={(e) => change({ categoryId: Number(e.target.value) })}>
              <option value="" disabled>
                {t("report.pick")}
              </option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {nameOf(c.name)}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label={t("report.line")} error={tried && wrong.title}>
          {(f) => <Input {...f} readOnly={!!phase} autoComplete="off" value={draft.title} placeholder={t("report.linePlaceholder")} onChange={(e) => change({ title: e.target.value })} />}
        </Field>
        <Field label={t("report.question")} error={tried && wrong.body}>
          {(f) => <Textarea {...f} readOnly={!!phase} value={draft.body} placeholder={t("report.questionPlaceholder")} onChange={(e) => change({ body: e.target.value })} />}
        </Field>
        <Screenshots form={report} />
        {!!report.error && <Reason form={report} />}
        {report.calledOff && (
          <Alert ref={intoSight} tone="warn" className="scroll-mb-40">
            {t("report.calledOff")}
          </Alert>
        )}
        <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-4">
          <p aria-live="polite" className="flex min-h-11 min-w-0 flex-1 basis-56 items-center gap-2.5 text-small text-muted">
            {category ? (
              <>
                <Faces people={category.goesTo} />
                <span className="min-w-0 [overflow-wrap:anywhere]">{t("report.goesTo", { names: listOf(category.goesTo) })}</span>
              </>
            ) : (
              t("report.goesToHint")
            )}
          </p>
          <Button type="submit" loading={!!phase} className="ml-auto max-sm:w-full">
            {t("report.send")}
          </Button>
        </div>
      </form>
      <div className="mt-[18px] space-y-1.5 border-t border-line pt-4 text-small [overflow-wrap:anywhere] text-muted">
        {mailbox && (
          <p>
            {t("report.orMail")}{" "}
            <a href={`mailto:${mailbox}`} className="font-semibold text-link underline underline-offset-3">
              {mailbox}
            </a>
          </p>
        )}
        <p>
          {t("report.idea")}{" "}
          <Link to="/say" className="font-semibold text-link underline underline-offset-3">
            {t("app.say")}
          </Link>
        </p>
      </div>
      {(sent ?? found) && (
        <SentDialog
          sent={(sent ?? found)!}
          onClose={() => {
            report.seen();
            setFound(null);
          }}
        />
      )}
    </Card>
  );
}

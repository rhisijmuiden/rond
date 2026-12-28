import { ApiError, Card, LoadFailed, Loading, Mono, PageHeader, Ring, buttonClass, hasRole, refreshLive, useLive, useSending, useSession } from "@rond/ui";
import { ChevronLeft } from "lucide-react";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useParams } from "react-router-dom";
import type { Ticket } from "../contract";
import { pictures } from "../screenshots/pictures";
import { SoftwareChip } from "../software/parts";
import { ticketUrl } from "../tickets/actions";
import { EMPTY, HELP } from "../tickets/answer";
import { Composer } from "../tickets/Composer";
import { Manage } from "../tickets/Manage";
import { UrgentChip, useNameOf } from "../tickets/parts";
import { StatusCard } from "../tickets/StatusCard";
import { Thread } from "../tickets/Thread";

/** What somebody still wanted to send to a ticket that is gone: to read, and to copy. */
function Unsent({ id }: { id: string }) {
  const { t } = useTranslation();
  const answers = ["reply", "close", "reopen"].map((form) => useSending(`${form}.${id}`, EMPTY, pictures));
  const question = useSending(`help.${id}`, HELP, pictures);
  const words = [...answers, question].map(({ draft }) => draft.body.trim()).filter(Boolean);
  if (words.length === 0) return null;
  return (
    <Card className="mb-6 w-full max-w-xl space-y-2 p-5 text-left">
      <p className="font-semibold">{t("ticket.unsent")}</p>
      <p className="[overflow-wrap:anywhere] whitespace-pre-wrap">{words.join("\n\n")}</p>
    </Card>
  );
}

/** A number that does not exist, was deleted, or belongs to somebody else: the server does not say which. */
function Missing({ id }: { id: string }) {
  const { t } = useTranslation();
  return (
    <div className="flex min-h-[50dvh] flex-col items-center justify-center text-center">
      <Ring value={0.5} size={96} className="mb-6 rotate-45" />
      <PageHeader title={t("ticket.missing")} description={t("ticket.missingText")} />
      <Unsent id={id} />
      <Link to="/#mine" className={buttonClass()}>
        {t("ticket.toMine")}
      </Link>
    </div>
  );
}

function Back() {
  const { t } = useTranslation();
  const { user } = useSession();
  const from = (useLocation().state as { from?: string } | null)?.from;
  const staff = hasRole(user, "staff");
  const list = staff ? "/tickets" : "/";
  // With the filter that was on, or what somebody was looking for.
  const to = from?.split("?")[0] === list ? from : list;
  const title = !staff ? "mine.title" : to.includes("show=done") ? "tickets.doneTitle" : "tickets.title";
  return (
    <Link to={staff ? to : `${to}#mine`} className="-ml-1.5 mb-2 inline-flex min-h-11 items-center gap-1 self-start rounded-md pr-2 font-semibold text-link hover:underline">
      <ChevronLeft className="size-5" aria-hidden />
      {t(title)}
    </Link>
  );
}

function View({ id }: { id: string }) {
  const { t } = useTranslation();
  const nameOf = useNameOf();
  const { user } = useSession();
  const url = /^\d{1,15}$/.test(id) ? ticketUrl(id) : null;
  const { data: ticket, error, refresh } = useLive<Ticket>(url);
  // Looking at a ticket marks it as read, so the marks in the menu and the lists can go. The same for what comes in later.
  const lastRead = ticket && (ticket.messages.at(-1)?.id ?? 0);
  useEffect(() => {
    if (url && lastRead !== undefined) void refreshLive("/api/tickets", url);
  }, [url, lastRead]);

  if (!url || (error instanceof ApiError && (error.status === 404 || error.status === 403))) return <Missing id={id} />;
  if (!ticket) return error ? <LoadFailed onRetry={refresh} /> : <Loading />;
  return (
    <>
      <Back />
      <PageHeader
        title={ticket.title}
        description={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <Mono className="text-small!">{ticket.id}</Mono>
            <span>{nameOf(ticket.category.name)}</span>
            {ticket.software && <SoftwareChip software={ticket.software} />}
            {ticket.reporter?.id !== user!.id && <span>{ticket.reporter ? t("ticket.reportedBy", { name: ticket.reporter.name }) : t("ticket.reporterGone")}</span>}
            {ticket.urgent && <UrgentChip />}
          </span>
        }
      />
      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_280px] lg:grid-rows-[auto_1fr] xl:grid-cols-[minmax(0,1fr)_340px] xl:gap-6">
        <div className="lg:col-start-2">
          <StatusCard ticket={ticket} />
        </div>
        <div className="min-w-0 space-y-3 lg:col-start-1 lg:row-span-2 lg:row-start-1">
          <Thread ticket={ticket} />
          <Composer ticket={ticket} />
        </div>
        <div className="lg:col-start-2">
          <Manage ticket={ticket} />
        </div>
      </div>
    </>
  );
}

/** One report with everything around it. Everybody has this page; what is on it, the server decides. */
export function TicketPage() {
  const { id = "" } = useParams();
  return <View key={id} id={id} />;
}

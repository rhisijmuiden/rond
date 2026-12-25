import { ApiError, LoadFailed, Loading, Mono, PageHeader, Ring, buttonClass, hasRole, refreshLive, useLive, useSession } from "@rond/ui";
import { ChevronLeft } from "lucide-react";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router-dom";
import type { Ticket } from "../contract";
import { ticketUrl } from "../tickets/actions";
import { Composer } from "../tickets/Composer";
import { Manage } from "../tickets/Manage";
import { UrgentChip, useNameOf } from "../tickets/parts";
import { StatusCard } from "../tickets/StatusCard";
import { Thread } from "../tickets/Thread";

/** A number that does not exist, was deleted, or belongs to somebody else: the server does not say which. */
function Missing() {
  const { t } = useTranslation();
  return (
    <div className="flex min-h-[50dvh] flex-col items-center justify-center text-center">
      <Ring value={0.5} size={96} className="mb-6 rotate-45" />
      <PageHeader title={t("ticket.missing")} description={t("ticket.missingText")} />
      <Link to="/" className={buttonClass()}>
        {t("ticket.toMine")}
      </Link>
    </div>
  );
}

function Back() {
  const { t } = useTranslation();
  const { user } = useSession();
  const staff = hasRole(user, "staff");
  return (
    <Link to={staff ? "/tickets" : "/"} className="-ml-1.5 mb-2 inline-flex min-h-11 items-center gap-1 rounded-md pr-2 font-semibold text-link hover:underline">
      <ChevronLeft className="size-5" aria-hidden />
      {t(staff ? "tickets.title" : "mine.title")}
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

  if (!url || (error instanceof ApiError && (error.status === 404 || error.status === 403))) return <Missing />;
  if (!ticket) return error ? <LoadFailed onRetry={() => void refresh()} /> : <Loading />;
  return (
    <>
      <Back />
      <PageHeader
        title={ticket.title}
        description={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <Mono className="text-[13px]!">{ticket.id}</Mono>
            <span>{nameOf(ticket.category.name)}</span>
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

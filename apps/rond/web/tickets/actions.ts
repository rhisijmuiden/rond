import { ApiError, get, post, refreshLive, setLive, useErrorText, type Tone } from "@rond/ui";
import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import type { Ticket } from "../contract";
import { firstName } from "./names";

export const ticketUrl = (id: number | string) => `/api/tickets/${id}`;

/** Every call that changes a ticket answers with the new one: show it, and let lists, counts and the team follow. Ready when they have. */
export function showTicket(ticket: Ticket) {
  setLive(ticketUrl(ticket.id), ticket);
  return refreshLive("/api/", ticketUrl(ticket.id));
}

/** Does something with a ticket and shows the outcome. When somebody else was first (409), the page catches up. */
export async function changeTicket(call: Promise<Ticket>) {
  try {
    void showTicket(await call);
  } catch (e) {
    if (e instanceof ApiError && e.status === 409) void refreshLive("/api/");
    throw e;
  }
}

export interface Outcome {
  tone: Tone;
  text: string;
}

/** Takes a ticket, and waits until the lists know. When somebody else was faster, it says who and shows how things are now. */
export function useTake() {
  const { t } = useTranslation();
  const errorText = useErrorText();
  return useCallback(
    async ({ id, title }: { id: number; title: string }): Promise<Outcome> => {
      try {
        await showTicket(await post<Ticket>(`${ticketUrl(id)}/take`));
        return { tone: "ok", text: t("tickets.taken", { title }) };
      } catch (e) {
        if (!(e instanceof ApiError) || e.code !== "already_taken") return { tone: "bad", text: errorText(e) };
        const ticket = await get<Ticket>(ticketUrl(id)).catch(() => null);
        if (ticket) await showTicket(ticket);
        return { tone: "warn", text: ticket?.assignee ? t("tickets.tooLate", { name: firstName(ticket.assignee.name) }) : errorText(e) };
      }
    },
    [t, errorText],
  );
}

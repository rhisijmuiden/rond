import { ApiError, dismiss, get, post, refreshLive, session, setLive, stateOf, tell, useErrorText, type Tone } from "@rond/ui";
import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import type { Ticket } from "../contract";
import { firstName } from "./names";

export const ticketUrl = (id: number | string) => `/api/tickets/${id}`;

/** Every call that changes a ticket answers with the new one: show it, and let lists, counts and the team follow. Ready when they have. */
export function showTicket(ticket: Ticket) {
  const url = ticketUrl(ticket.id);
  const shown = stateOf(url).data as Ticket | undefined;
  if (shown && shown.updatedAt > ticket.updatedAt) return refreshLive("/api/"); // an answer that took long: ask how it is now
  setLive(url, ticket);
  return refreshLive("/api/", url);
}

/** For a call that failed. Somebody else was first, or only the answer got lost: the page has to catch up. */
export function catchUp(e: unknown): never {
  void refreshLive("/api/");
  throw e;
}

type Which = Pick<Ticket, "id" | "title" | "updatedAt">;

/** The same for a button without a form or a dialog. Whoever walked on meanwhile hears on the next page that it failed. */
function orTell({ id, title, updatedAt }: Which) {
  const { pathname } = window.location;
  const me = session.get().user?.id;
  const form = `change.${id}`;
  dismiss((o) => o.form === form); // that was about the time before
  return async (error: unknown) => {
    if (window.location.pathname !== pathname) {
      // When the ticket has changed since, it did arrive and only the answer got lost. That somebody else was first is always said.
      const now = await get<Ticket>(ticketUrl(id)).catch(() => null);
      const failed = !now || now.updatedAt === updatedAt || (error instanceof ApiError && error.code === "already_taken");
      if (failed && session.get().user?.id === me) tell({ form, title, text: "ticket.notDone", error, to: `/tickets/${id}`, link: "tickets.view" });
    }
    return catchUp(error);
  };
}

/** Does something with a ticket and shows the outcome. */
export const changeTicket = async (ticket: Which, call: Promise<Ticket>) => void showTicket(await call.catch(orTell(ticket)));

export interface Outcome {
  tone: Tone;
  text: string;
}

/** Takes a ticket, and waits until the lists know. When somebody else was faster, it says who and shows how things are now. */
export function useTake() {
  const { t } = useTranslation();
  const errorText = useErrorText();
  return useCallback(
    async (free: Which): Promise<Outcome> => {
      const url = ticketUrl(free.id);
      try {
        await showTicket(await post<Ticket>(`${url}/take`).catch(orTell(free)));
        return { tone: "ok", text: t("tickets.taken", { title: free.title }) };
      } catch (e) {
        if (!(e instanceof ApiError) || e.code !== "already_taken") return { tone: "bad", text: errorText(e) };
        const ticket = await get<Ticket>(url).catch(() => null);
        if (ticket) await showTicket(ticket);
        return { tone: "warn", text: ticket?.assignee ? t("tickets.tooLate", { name: firstName(ticket.assignee.name) }) : errorText(e) };
      }
    },
    [t, errorText],
  );
}

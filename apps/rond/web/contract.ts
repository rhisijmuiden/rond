import type { Role } from "@rond/ui";

/** What the server sends, as agreed in docs/api-contract.md under "Tickets". */
export interface Name {
  en: string;
  nl: string;
}
export interface Person {
  id: number;
  name: string;
}
export type Status = "new" | "busy" | "waiting" | "done";
export interface Attachment {
  id: string;
  name: string;
  type: string;
  size: number;
  width: number;
  height: number;
}

export interface TicketSummary {
  id: number;
  title: string;
  category: { id: number; name: Name };
  status: Status;
  urgent: boolean;
  /** null: the account was deleted. */
  reporter: Person | null;
  assignee: Person | null;
  helpers: Person[];
  createdAt: string;
  updatedAt: string;
  closedAt: string | null;
  /** Someone else added something since you last looked. */
  unread: boolean;
}
export type EventType = "taken" | "assigned" | "released" | "help" | "helpEnded" | "status" | "category" | "urgent" | "closed" | "reopened";
export interface Message {
  id: number;
  kind: "reply" | "note" | "event";
  /** null: the account was deleted, or Rond did it itself because someone lost their role. */
  author: Person | null;
  body: string;
  createdAt: string;
  attachments: Attachment[];
  event?: { type: EventType; person?: Person | null; status?: Status; category?: Name; urgent?: boolean };
}
export type Action = "reply" | "note" | "take" | "release" | "assign" | "help" | "status" | "category" | "urgent" | "close" | "reopen" | "delete";
export interface Ticket extends TicketSummary {
  body: string;
  attachments: Attachment[];
  /** Oldest first. */
  messages: Message[];
  /** For staff only. false: the reporter has no mail address that works, and only sees a question when they look in Rond. */
  reporterReachable?: boolean;
  /** The only thing that decides which buttons there are. */
  can: Record<Action, boolean>;
}
export interface TicketList {
  tickets: TicketSummary[];
}
export interface Counts {
  mineUnread: number;
  /** The rest is for staff only. */
  open?: number;
  free?: number;
  assigned?: number;
  assignedUnread?: number;
}

export interface WaitingMail {
  /** All mail that waits, once one was tried twice. */
  waiting: number;
  /** A code of `errors`, or what the mail server or Microsoft said. */
  error: string | null;
}

export interface Category {
  id: number;
  name: Name;
  /** Who gets a report in this category. */
  goesTo: Person[];
}
export interface CategorySettings {
  id: number;
  name: Name;
  fixerIds: number[];
  archived: boolean;
  tickets: number;
}
export interface CategoriesAdmin {
  categories: CategorySettings[];
  staff: Pick<Colleague, "id" | "name" | "reachable">[];
}

export interface Colleague extends Person {
  roles: Role[];
  /** false: without a mail address, so nobody could tell this person. Only offer them to themselves. */
  reachable: boolean;
  categoryIds: number[];
  /** Open tickets. */
  assigned: number;
  helping: number;
}
export interface Team {
  people: Colleague[];
  me: { mailNew: boolean };
  /** Whether outgoing mail is on at all. */
  mailEnabled: boolean;
}

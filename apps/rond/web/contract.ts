import type { Role } from "@rond/ui";
import type { SoftwareName } from "../shared/software/contract";

/** What the server sends, as agreed in docs/api-contract.md under "Tickets" and "Mailbox". */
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
/** What is no picture. Only to download. */
export interface MailFile {
  id: string;
  name: string;
  size: number;
}
/** What there is to say about something that came by mail. */
export interface ByMail {
  /** When it came in, by the clock of Microsoft. */
  at: string;
  /** Files that did not come along. An empty name: Rond could not find out which files there were. */
  leftOut?: { name: string; why: "kind" | "size" | "count" | "link" | "failed" }[];
  /** How many small pictures stayed out, such as the logo of a signature. */
  small?: number;
  /** Not all of the text is here: it was too long, or a mail of somebody else stood in it. */
  cut?: true;
  /** For staff only. An administrator took it in by hand, so Rond did not check who sent it. null: that account was deleted. */
  takenInBy?: Person | null;
}

export interface TicketSummary {
  id: number;
  title: string;
  category: { id: number; name: Name };
  /** What it is about, when it is about software. */
  software: SoftwareName | null;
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
  files: MailFile[];
  mail?: ByMail;
  event?: { type: EventType; person?: Person | null; status?: Status; category?: Name; urgent?: boolean };
}
export type Action = "reply" | "note" | "take" | "release" | "assign" | "help" | "status" | "category" | "urgent" | "close" | "reopen" | "delete";
export interface Ticket extends TicketSummary {
  body: string;
  attachments: Attachment[];
  files: MailFile[];
  mail?: ByMail;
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
  /** For administrators only: mails that wait for them. */
  mailCheck?: number;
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

export interface Mailbox {
  /** The one that Rond sends from. null: not through Microsoft 365, or sending is off. */
  address: string | null;
  /** waiting: Microsoft has not let Rond in since it was turned on. */
  state: "off" | "waiting" | "ok" | "failing";
  /** Why it is off. `movedAway`: Rond no longer sends through Microsoft. `movedBack`: it did something else in between. */
  off: "never" | "byHand" | "restored" | "moved" | "movedAway" | "movedBack" | "tooWide" | null;
  /** A code of `errors`. With "ok" as well: the last time went wrong, but not for long yet. */
  error: string | null;
  /** When Rond looks again. */
  nextAt: string | null;
  lastOkAt: string | null;
  failingSince: string | null;
  /** Mail from before this moment stays where it is. */
  startAt: string | null;
  /** How many mails there were when it was turned on. */
  inbox: number | null;
  /** The last one of a colleague. */
  lastMail: { at: string; ticketId: number | null } | null;
  /** Rond cannot open the mailbox of who turned it on. null: it could not find out. */
  othersClosed: boolean | null;
  categoryId: number | null;
  /** Other addresses of this mailbox. */
  own: string[];
  /** Who has an address there is a colleague. */
  domains: string[];
  /** How many mails are in the two piles. */
  check: number;
  other: number;
  /** The last four, of different colleagues, all ended as `unsure`. */
  allUnsure: boolean;
  /** Somebody gets a mail when something is wrong. */
  alerts: boolean;
}
export type Reason = "unsure" | "unknown" | "notForUs" | "whichReport" | "notInReport" | "forwardedNote" | "tooMany" | "empty" | "unreadable" | "bounce" | "outside" | "automatic";
export interface MailInPile {
  id: number;
  /** Why it is no ticket and no message. The last two are in `other`. */
  reason: Reason;
  /** The words of a stranger, and who in Rond has this address. */
  sender: { address: string | null; name: string | null; person: Person | null };
  subject: string;
  receivedAt: string;
  /** The first 2000 characters. null in `other`, and when it could not be read. */
  text: string | null;
  /** Where it seems to belong. */
  ticket: { id: number; title: string } | null;
  /** With `unsure`: the lines that Rond doubts. */
  detail: string | null;
}
export interface Mails {
  /** Newest first, the last 100. */
  check: MailInPile[];
  /** The last 50. */
  other: MailInPile[];
}

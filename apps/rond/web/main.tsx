import "@rond/ui/styles.css";
import { lazyPage, mountPlatformApp } from "@rond/ui";
import { CircleDot, Inbox, Plus, Tags, UsersRound } from "lucide-react";
import handbookEn from "./handbook/i18n/en.json";
import handbookNl from "./handbook/i18n/nl.json";
import textEn from "./handbook/text/i18n/en.json";
import textNl from "./handbook/text/i18n/nl.json";
import "./handbook/text/text.css"; // only here: a test in Node cannot load a part that brings a stylesheet along
import en from "./i18n/en.json";
import nl from "./i18n/nl.json";
import { ReportPage } from "./pages/Report";
import { TicketPage } from "./pages/Ticket";
import { AnswersBadge, MailBadge, OpenBadge } from "./tickets/badges";

// People start on the report page, or on the ticket that a mail is about. The rest comes after it, so nobody waits for pages that most people never see.
const TicketsPage = lazyPage(() => import("./pages/Tickets"), "TicketsPage");
const TeamPage = lazyPage(() => import("./pages/Team"), "TeamPage");
const CategoriesPage = lazyPage(() => import("./pages/Categories"), "CategoriesPage");
const MailboxPage = lazyPage(() => import("./pages/Mailbox"), "MailboxPage");

/** Every part has groups of its own, but shares `errors`. */
const join = (app: typeof en, handbook: typeof handbookEn, text: typeof textEn) => ({ ...app, ...handbook, ...text, errors: { ...app.errors, ...handbook.errors } });

mountPlatformApp({
  appName: "Rond",
  nav: [
    { label: "app.everyone", items: [{ to: "/", label: "app.report", icon: Plus, end: true, badge: AnswersBadge }] },
    {
      label: "app.fixers",
      role: "staff",
      items: [
        { to: "/tickets", label: "app.tickets", icon: CircleDot, badge: OpenBadge },
        { to: "/team", label: "app.team", icon: UsersRound },
      ],
    },
  ],
  adminNav: [
    { to: "/settings/categories", label: "app.categories", icon: Tags },
    { to: "/settings/mailbox", label: "mailbox.title", icon: Inbox, badge: MailBadge },
  ],
  routes: [
    { path: "/", element: <ReportPage /> },
    { path: "/tickets/:id", element: <TicketPage /> },
    { path: "/tickets", element: <TicketsPage />, role: "staff" },
    { path: "/team", element: <TeamPage />, role: "staff" },
    { path: "/settings/categories", element: <CategoriesPage />, role: "admin" },
    { path: "/settings/mailbox", element: <MailboxPage />, role: "admin" },
  ],
  translations: { en: join(en, handbookEn, textEn), nl: join(nl, handbookNl, textNl) },
});

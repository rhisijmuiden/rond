import "@rond/ui/styles.css";
import { lazyPage, mountPlatformApp } from "@rond/ui";
import { ArrowUp, BookOpen, CircleDot, Inbox, LayoutGrid, Link, Plus, SquareKanban, Tags, UsersRound } from "lucide-react";
import handbookEn from "./handbook/i18n/en.json";
import handbookNl from "./handbook/i18n/nl.json";
import textEn from "./handbook/text/i18n/en.json";
import textNl from "./handbook/text/i18n/nl.json";
import "./handbook/text/text.css"; // only here: a test in Node cannot load a part that brings a stylesheet along
import en from "./i18n/en.json";
import nl from "./i18n/nl.json";
import { ReportPage } from "./pages/Report";
import { TicketPage } from "./pages/Ticket";
import projectsEn from "./projects/i18n/en.json";
import projectsNl from "./projects/i18n/nl.json";
import { ProjectsBadge, SayBadge, StaffOrSay } from "./projects/menu";
import softwareEn from "./software/i18n/en.json";
import softwareNl from "./software/i18n/nl.json";
import { AnswersBadge, MailBadge, OpenBadge } from "./tickets/badges";

// People start on the report page, or on the ticket that a mail is about. The rest comes after it, so nobody waits for pages that most people never see.
const TicketsPage = lazyPage(() => import("./pages/Tickets"), "TicketsPage");
const TeamPage = lazyPage(() => import("./pages/Team"), "TeamPage");
const HandbookPage = lazyPage(() => import("./pages/Handbook"), "HandbookPage");
const ArticlePage = lazyPage(() => import("./pages/Article"), "ArticlePage");
const WritePage = lazyPage(() => import("./pages/Write"), "WritePage");
const VersionsPage = lazyPage(() => import("./pages/Versions"), "VersionsPage");
const LinksPage = lazyPage(() => import("./pages/Links"), "LinksPage");
const CategoriesPage = lazyPage(() => import("./pages/Categories"), "CategoriesPage");
const HandbookSettingsPage = lazyPage(() => import("./pages/HandbookSettings"), "HandbookSettingsPage");
const MailboxPage = lazyPage(() => import("./pages/Mailbox"), "MailboxPage");

const SayPage = lazyPage(() => import("./software/SayPage"), "SayPage");
const SoftwarePage = lazyPage(() => import("./software/SoftwarePage"), "SoftwarePage");
const BoardPage = lazyPage(() => import("./projects/ProjectsPage"), "BoardPage");
const TimelinePage = lazyPage(() => import("./projects/ProjectsPage"), "TimelinePage");
const DonePage = lazyPage(() => import("./projects/ProjectsPage"), "DonePage");

/** Every part has groups of its own, but shares `errors`. */
const join = (app: typeof en, handbook: typeof handbookEn, text: typeof textEn, projects: typeof projectsEn, software: typeof softwareEn) => ({ ...app, ...handbook, ...text, ...projects, ...software, errors: { ...app.errors, ...handbook.errors, ...projects.errors, ...software.errors } });

mountPlatformApp({
  appName: "Rond",
  nav: [
    {
      label: "app.everyone",
      items: [
        { to: "/", label: "app.report", icon: Plus, end: true, badge: AnswersBadge },
        { to: "/say", label: "app.say", icon: ArrowUp, badge: SayBadge },
        { to: "/software", label: "app.software", icon: LayoutGrid },
      ],
    },
    {
      label: "app.fixers",
      role: "staff",
      items: [
        { to: "/tickets", label: "app.tickets", icon: CircleDot, badge: OpenBadge },
        { to: "/projects", label: "app.projects", icon: SquareKanban, badge: ProjectsBadge },
        { to: "/handbook", label: "handbook.title", icon: BookOpen },
        { to: "/links", label: "links.title", icon: Link },
        { to: "/team", label: "app.team", icon: UsersRound },
      ],
    },
  ],
  adminNav: [
    { to: "/settings/categories", label: "app.categories", icon: Tags },
    { to: "/settings/handbook", label: "handbook.title", icon: BookOpen },
    { to: "/settings/mailbox", label: "mailbox.title", icon: Inbox, badge: MailBadge },
  ],
  routes: [
    { path: "/", element: <ReportPage /> },
    { path: "/tickets/:id", element: <TicketPage /> },
    { path: "/tickets", element: <TicketsPage />, role: "staff" },
    { path: "/say", element: <SayPage /> },
    { path: "/software", element: <SoftwarePage /> },
    ...[
      { path: "/projects", page: <BoardPage /> },
      { path: "/projects/timeline", page: <TimelinePage /> },
      { path: "/projects/done", page: <DonePage /> },
    ].map(({ path, page }) => ({ path, element: <StaffOrSay>{page}</StaffOrSay> })),
    { path: "/handbook", element: <HandbookPage />, role: "staff" },
    { path: "/handbook/new", element: <WritePage />, role: "staff" },
    { path: "/handbook/:id", element: <ArticlePage />, role: "staff" },
    { path: "/handbook/:id/edit", element: <WritePage />, role: "staff" },
    { path: "/handbook/:id/versions", element: <VersionsPage />, role: "staff" },
    { path: "/links", element: <LinksPage />, role: "staff" },
    { path: "/team", element: <TeamPage />, role: "staff" },
    { path: "/settings/categories", element: <CategoriesPage />, role: "admin" },
    { path: "/settings/handbook", element: <HandbookSettingsPage />, role: "admin" },
    { path: "/settings/mailbox", element: <MailboxPage />, role: "admin" },
  ],
  translations: { en: join(en, handbookEn, textEn, projectsEn, softwareEn), nl: join(nl, handbookNl, textNl, projectsNl, softwareNl) },
});

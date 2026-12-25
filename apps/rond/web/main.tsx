import "@rond/ui/styles.css";
import { lazyPage, mountPlatformApp } from "@rond/ui";
import { CircleDot, Plus, Tags, UsersRound } from "lucide-react";
import en from "./i18n/en.json";
import nl from "./i18n/nl.json";
import { ReportPage } from "./pages/Report";
import { AnswersBadge, OpenBadge } from "./tickets/badges";

// Everyone starts on the report page. The rest is downloaded when someone goes there: most people never see it.
const TicketPage = lazyPage(() => import("./pages/Ticket"), "TicketPage");
const TicketsPage = lazyPage(() => import("./pages/Tickets"), "TicketsPage");
const TeamPage = lazyPage(() => import("./pages/Team"), "TeamPage");
const CategoriesPage = lazyPage(() => import("./pages/Categories"), "CategoriesPage");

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
  adminNav: [{ to: "/settings/categories", label: "app.categories", icon: Tags }],
  routes: [
    { path: "/", element: <ReportPage /> },
    { path: "/tickets/:id", element: <TicketPage /> },
    { path: "/tickets", element: <TicketsPage />, role: "staff" },
    { path: "/team", element: <TeamPage />, role: "staff" },
    { path: "/settings/categories", element: <CategoriesPage />, role: "admin" },
  ],
  translations: { en, nl },
});

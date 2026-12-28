import { NavCount, hasRole, useLive, useSession } from "@rond/ui";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, useLocation } from "react-router-dom";
import { PROPOSALS } from "../software/ideas";
import { PROJECTS } from "./store";

const useNews = (shelf: { counts: string }, on = true) => useLive<{ news: number }>(on ? shelf.counts : null).data?.news ?? 0;

/** One mark for one thing: staff get the news of projects here, everybody else at "Have your say". */
export function ProjectsBadge() {
  const { t } = useTranslation();
  const count = useNews(PROJECTS);
  return <NavCount news value={count} label={t("app.projectNews", { count })} />;
}
/** The ideas and plans are there for everybody. One number, and in words what it is made of. */
export function SayBadge() {
  const { t } = useTranslation();
  const { user } = useSession();
  const projects = useNews(PROJECTS, !hasRole(user, "staff"));
  const ideas = useNews(PROPOSALS);
  return <NavCount news value={projects + ideas} label={[projects && t("app.projectNews", { count: projects }), ideas && t("app.ideaNews", { count: ideas })].filter(Boolean).join(", ")} />;
}

/** The board is for staff. Somebody without a role who gets the link of a colleague sees the same project at "Have your say". */
export function StaffOrSay({ children }: { children: ReactNode }) {
  const { user } = useSession();
  const { search } = useLocation();
  return hasRole(user, "staff") ? children : <Navigate to={`/say${search}`} replace />;
}

import { NavCount, hasRole, useLive, useSession } from "@rond/ui";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, useLocation } from "react-router-dom";
import { COUNTS } from "./store";

/** Projects with something new. One mark for one thing: staff get it at Projects, everybody else at "Have your say". */
function NewsBadge({ staff }: { staff: boolean }) {
  const { t } = useTranslation();
  const { user } = useSession();
  const mine = hasRole(user, "staff") === staff;
  const count = useLive<{ news: number }>(mine ? COUNTS : null).data?.news ?? 0;
  return <NavCount news value={count} label={t("app.projectNews", { count })} />;
}
export const ProjectsBadge = () => <NewsBadge staff />;
export const SayBadge = () => <NewsBadge staff={false} />;

/** The board is for staff. Somebody without a role who gets the link of a colleague sees the same project at "Have your say". */
export function StaffOrSay({ children }: { children: ReactNode }) {
  const { user } = useSession();
  const { search } = useLocation();
  return hasRole(user, "staff") ? children : <Navigate to={`/say${search}`} replace />;
}

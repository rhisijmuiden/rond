import { useTranslation } from "react-i18next";
import type { Role } from "../roles";
import { Chip, type Tone } from "./ui";

const ROLE_TONE: Record<Role, Tone> = { fixer: "info", lead: "warn", admin: "bad" };

/** What someone is, in chips: somebody without a role is a customer. */
export function RoleChips({ roles }: { roles: Role[] }) {
  const { t } = useTranslation();
  return (
    <span className="flex flex-wrap gap-1.5">
      {roles.length === 0 && <Chip>{t("roles.customer.name")}</Chip>}
      {roles.map((r) => (
        <Chip key={r} tone={ROLE_TONE[r]}>
          {t(`roles.${r}.name`)}
        </Chip>
      ))}
    </span>
  );
}

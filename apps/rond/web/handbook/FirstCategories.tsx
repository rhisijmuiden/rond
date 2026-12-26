import { Alert, ApiError, Button, Card, buttonClass, hasRole, post, refreshLive, useErrorText, useSession } from "@rond/ui";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation } from "react-router-dom";
import { HANDBOOK } from "./actions";

const SUGGESTED = ["broadcast", "studio", "network", "website", "accounts", "building"] as const;
export const CATEGORIES = "/api/settings/handbook/categories";

/** A new installation has no main categories. An administrator takes over what we suggest, or makes them. */
export function FirstCategories() {
  const { t, i18n } = useTranslation();
  const { user } = useSession();
  const { pathname } = useLocation();
  const errorText = useErrorText();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  if (!hasRole(user, "admin")) return <Card className="px-5 py-12 text-center">{t("handbook.first.wait")}</Card>;

  const take = async () => {
    setBusy(true);
    setError(null);
    const [en, nl] = [i18n.getFixedT("en"), i18n.getFixedT("nl")];
    const failed = await post(CATEGORIES, { names: SUGGESTED.map((key) => ({ en: en(`handbook.suggested.${key}`), nl: nl(`handbook.suggested.${key}`) })) }).then(() => null, (e: unknown) => e);
    // A name that is taken: a colleague was first, or only the answer got lost. Then they are there.
    await refreshLive("/api/");
    setBusy(false);
    if (!(failed instanceof ApiError && failed.code === "main_category_name_taken")) setError(failed);
  };
  return (
    <Card className="p-5 md:p-8">
      <h2 className="text-lg leading-snug tracking-tight">{t("handbook.first.title")}</h2>
      <p className="mt-1 max-w-prose text-muted">{t("handbook.first.text")}</p>
      <ul className="my-5 flex flex-wrap gap-2">
        {SUGGESTED.map((key) => (
          <li key={key} className="rounded-md bg-surface-2 px-3.5 py-2 font-semibold">
            {t(`handbook.suggested.${key}`)}
          </li>
        ))}
      </ul>
      {!!error && (
        <Alert tone="bad" className="mb-5">
          {errorText(error)}
        </Alert>
      )}
      <div className="flex flex-wrap gap-2.5">
        <Button loading={busy} onClick={() => void take()}>
          {t("handbook.first.take")}
        </Button>
        {pathname !== "/settings/handbook" && (
          <Link to="/settings/handbook" className={buttonClass("secondary")}>
            {t("handbook.first.own")}
          </Link>
        )}
      </div>
    </Card>
  );
}

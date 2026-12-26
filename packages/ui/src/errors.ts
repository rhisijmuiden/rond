import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { ApiError } from "./api";

/**
 * Turns a failed call into a sentence. Codes come from docs/api-contract.md; a text with {{reason}} and an unknown code show
 * what the server said. With `mailbox_too_wide` that is a cause with a text of its own, such as `mailbox_too_wide_entra`.
 */
export function useErrorText() {
  const { t, i18n } = useTranslation();
  return useCallback(
    (e: unknown) => {
      if (!(e instanceof ApiError)) return t("errors.offline");
      const issue = (e.body as { issues?: { message?: string }[] } | null)?.issues?.[0]?.message;
      for (const code of [issue, e.code]) if (code && i18n.exists(`errors.${code}`)) return t(`errors.${code}`, { reason: e.message, context: e.message });
      return e.message && e.message !== e.code ? t("errors.withReason", { reason: e.message }) : t("errors.generic");
    },
    [t, i18n],
  );
}

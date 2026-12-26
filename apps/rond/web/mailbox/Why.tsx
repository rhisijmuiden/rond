import { ApiError, useErrorText } from "@rond/ui";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";

const MAIL = { to: "/settings/mail", label: "mailbox.toMail" };
const SIGN_IN = { to: "/settings/sign-in", label: "mail.toSignIn" };
/** Where somebody solves it. The rest is solved on the page itself, or by waiting. */
const PLACES: Record<string, typeof MAIL> = {
  mailbox_needs_microsoft: MAIL,
  mailbox_missing: MAIL,
  mailbox_needs_domain: SIGN_IN,
  mail_needs_app: SIGN_IN,
  mail_app_secret: SIGN_IN,
  mail_app_unknown: SIGN_IN,
};

/** Why Rond cannot read the mailbox, and the way to the page where somebody solves that. */
export function Why({ error }: { /** A failed call, or only the code. */ error: unknown }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const problem = typeof error === "string" ? new ApiError(0, error, "") : error;
  const place = problem instanceof ApiError && PLACES[problem.code];
  return (
    <p>
      {errorText(problem)}{" "}
      {place && (
        <Link to={place.to} className="font-semibold underline underline-offset-3">
          {t(place.label)}
        </Link>
      )}
    </p>
  );
}

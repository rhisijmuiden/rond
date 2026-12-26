import { LogOut } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { put } from "../api";
import { RoleChips } from "../components/RoleChips";
import { Alert, Button, Field, Input, PageHeader, SettingsCard } from "../components/ui";
import { useErrorText } from "../errors";
import { useSession, type SessionUser } from "../session";
import type { Result } from "../settings";

/** Runs one of the forms on this page and remembers what came of it. */
function useAction() {
  const errorText = useErrorText();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const run = async (fn: () => Promise<string>) => {
    setBusy(true);
    setResult(null);
    try {
      setResult({ tone: "ok", text: await fn() });
    } catch (e) {
      setResult({ tone: "bad", text: errorText(e) });
    } finally {
      setBusy(false);
    }
  };
  return { busy, run, message: result && <Alert tone={result.tone}>{result.text}</Alert> };
}

function Profile({ user }: { user: SessionUser }) {
  const { t } = useTranslation();
  const { refresh } = useSession();
  /** What was typed here, and only that is sent. An administrator can have changed the rest since this page was loaded. */
  const [typed, setTyped] = useState<{ displayName?: string; email?: string }>({});
  const { busy, run, message } = useAction();
  const save = () =>
    run(async () => {
      await put("/api/auth/profile", { displayName: typed.displayName?.trim(), email: typed.email === undefined ? undefined : typed.email.trim() || null });
      await refresh();
      setTyped((now) => (now === typed ? {} : now)); // somebody can be typing again already
      return t("common.saved");
    });
  return (
    <form
      className="grid gap-5 md:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <Field label={t("account.name")}>{(f) => <Input {...f} autoComplete="name" value={typed.displayName ?? user.displayName ?? ""} onChange={(e) => setTyped({ ...typed, displayName: e.target.value })} />}</Field>
      <Field label={t("account.email")}>{(f) => <Input {...f} type="email" autoComplete="email" value={typed.email ?? user.email ?? ""} onChange={(e) => setTyped({ ...typed, email: e.target.value })} />}</Field>
      <div className="space-y-4 md:col-span-2">
        {message}
        <Button type="submit" loading={busy}>
          {t("common.save")}
        </Button>
      </div>
    </form>
  );
}

function Password() {
  const { t } = useTranslation();
  const { refresh } = useSession();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const { busy, run, message } = useAction();
  const save = () =>
    run(async () => {
      await put("/api/auth/password", { current, next });
      setCurrent("");
      setNext("");
      await refresh();
      return t("account.passwordChanged");
    });
  return (
    <form
      className="grid gap-5 md:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <Field label={t("account.currentPassword")}>{(f) => <Input {...f} type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />}</Field>
      <Field label={t("account.newPassword")} hint={t("account.passwordHint")}>
        {(f) => <Input {...f} type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />}
      </Field>
      <div className="space-y-4 md:col-span-2">
        {message}
        <Button type="submit" loading={busy} disabled={!current || next.length < 10}>
          {t("account.changePassword")}
        </Button>
      </div>
    </form>
  );
}

export function AccountPage() {
  const { t } = useTranslation();
  const { user, signOut } = useSession();
  if (!user) return null;
  const local = user.authProvider === "local";
  return (
    <>
      <PageHeader
        title={t("account.title")}
        description={user.username}
        actions={
          <Button variant="secondary" icon={<LogOut className="size-4" aria-hidden />} onClick={() => void signOut()}>
            {t("nav.logout")}
          </Button>
        }
      />
      <div className="space-y-5">
        <SettingsCard title={t("account.profile")} description={t(local ? "account.profileLocal" : "account.profileMicrosoft")}>
          {local ? (
            <Profile user={user} />
          ) : (
            <dl className="grid gap-5 md:grid-cols-2">
              <div>
                <dt className="text-small text-muted">{t("account.name")}</dt>
                <dd className="font-semibold break-words">{user.displayName ?? user.username}</dd>
              </div>
              <div>
                <dt className="text-small text-muted">{t("account.email")}</dt>
                <dd className="font-semibold break-words">{user.email ?? user.username}</dd>
              </div>
            </dl>
          )}
        </SettingsCard>
        <SettingsCard title={t("account.roles")} description={t("account.rolesIntro")}>
          <RoleChips roles={user.roles} />
        </SettingsCard>
        {local && (
          <SettingsCard title={t("account.changePassword")} description={t("account.passwordIntro")}>
            <Password />
          </SettingsCard>
        )}
      </div>
    </>
  );
}

import { Pencil, Search, Trash2, UserRoundPlus } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { del, get, post, put } from "../api";
import { Avatar } from "../components/Avatar";
import { ConfirmDialog, Dialog } from "../components/Dialog";
import { Alert, Button, Card, Chip, Field, IconButton, Input, LoadFailed, Loading, PageHeader, Pill, cx, type Tone } from "../components/ui";
import { useErrorText } from "../errors";
import { currentLanguage, formatDateTime } from "../i18n";
import { ROLES, type Role } from "../roles";
import { useSession } from "../session";

interface Person {
  id: number;
  username: string;
  displayName: string | null;
  email: string | null;
  roles: Role[];
  authProvider: "local" | "entra";
  /** Microsoft account that signed in at least once. */
  linked: boolean;
  lastSeenAt: string | null;
}

const ROLE_TONE: Record<Role, Tone> = { fixer: "info", lead: "warn", admin: "bad" };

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

/** Someone's roles as large tick boxes, each with what it allows. */
function RolePicker({ value, onChange }: { value: Role[]; onChange: (roles: Role[]) => void }) {
  const { t } = useTranslation();
  return (
    <fieldset>
      <legend className="mb-1.5 font-semibold">{t("people.roles")}</legend>
      <div className="grid gap-2">
        {ROLES.map((r) => {
          const on = value.includes(r);
          return (
            <label key={r} className={cx("flex cursor-pointer items-start gap-3 rounded-md border px-3.5 py-3 transition-colors", on ? "border-brand bg-brand-soft" : "border-line hover:border-brand-light")}>
              <input type="checkbox" checked={on} onChange={() => onChange(ROLES.filter((x) => (x === r ? !on : value.includes(x))))} className="mt-0.5 size-[18px] shrink-0 accent-brand" />
              <span>
                <span className="block font-semibold">{t(`roles.${r}.name`)}</span>
                <span className="block text-[13px] text-muted">{t(`roles.${r}.hint`)}</span>
              </span>
            </label>
          );
        })}
      </div>
      <p className="mt-1.5 text-[13px] text-muted">{t("people.rolesHint")}</p>
    </fieldset>
  );
}

function PersonDialog({ person, onClose, onSaved }: { /** null: add someone. */ person: Person | null; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const { sso } = useSession();
  const [local, setLocal] = useState(person?.authProvider === "local");
  const [username, setUsername] = useState(person?.username ?? "");
  const [displayName, setDisplayName] = useState(person?.displayName ?? "");
  const [email, setEmail] = useState(person?.email ?? "");
  const [roles, setRoles] = useState<Role[]>(person?.roles ?? []);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setBusy(true);
    setError(null);
    // Microsoft knows the name and address of its own accounts; both are filled in at every sign-in.
    const details = local ? { displayName: displayName.trim() || null, email: email.trim() || null, password: password || undefined } : {};
    try {
      if (person) await put(`/api/users/${person.id}`, { roles, ...details });
      else await post("/api/users", { username: username.trim(), authProvider: local ? "local" : "entra", roles, language: currentLanguage(), ...details });
      onSaved();
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };

  return (
    <Dialog
      title={person ? person.displayName || person.username : t("people.add")}
      onClose={onClose}
      onSubmit={() => void save()}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" loading={busy} disabled={!username.trim() || (!person && local && password.length < 10)}>
            {t(person ? "common.save" : "common.add")}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        {error && <Alert tone="bad">{error}</Alert>}
        {person ? (
          <p className="[overflow-wrap:anywhere] text-muted">{person.username}</p>
        ) : local ? (
          <Field label={t("auth.username")}>{(f) => <Input {...f} key="local" value={username} autoCapitalize="none" autoComplete="off" onChange={(e) => setUsername(e.target.value)} />}</Field>
        ) : (
          <Field label={t("people.address")} hint={t("people.addressHint")}>
            {(f) => <Input {...f} key="entra" type="email" value={username} autoComplete="off" placeholder={t("people.addressPlaceholder")} onChange={(e) => setUsername(e.target.value)} />}
          </Field>
        )}
        {!person && !local && !sso && (
          <Alert tone="warn">
            {t("people.ssoOff")}{" "}
            <Link to="/settings/sign-in" className="font-semibold underline underline-offset-3">
              {t("nav.sso")}
            </Link>
          </Alert>
        )}
        {local && (
          <div className="grid gap-4 md:grid-cols-2">
            <Field label={t("account.name")} optional>
              {(f) => <Input {...f} value={displayName} autoComplete="off" onChange={(e) => setDisplayName(e.target.value)} />}
            </Field>
            <Field label={t("account.email")} optional>
              {(f) => <Input {...f} type="email" value={email} autoComplete="off" onChange={(e) => setEmail(e.target.value)} />}
            </Field>
            <Field label={t(person ? "account.newPassword" : "auth.password")} hint={t(person ? "people.keepPassword" : "account.passwordHint")} className="md:col-span-2">
              {(f) => <Input {...f} type="password" value={password} autoComplete="new-password" onChange={(e) => setPassword(e.target.value)} />}
            </Field>
          </div>
        )}
        <RolePicker value={roles} onChange={setRoles} />
        {!person && (
          <button type="button" onClick={() => setLocal(!local)} className="min-h-6 text-left text-[13px] font-semibold text-link underline underline-offset-3">
            {t(local ? "people.useMicrosoft" : "people.useLocal")}
          </button>
        )}
      </div>
    </Dialog>
  );
}

type Filter = "all" | "withRole" | "waiting";
const FILTERS: Record<Filter, (p: Person) => boolean> = {
  all: () => true,
  withRole: (p) => p.roles.length > 0,
  waiting: (p) => p.authProvider === "entra" && !p.linked,
};

const TH = "border-b border-line px-2.5 py-3 text-left text-xs font-semibold text-muted first:pl-[18px]";
const TD = "border-b border-line px-2.5 py-3 group-last:border-b-0 first:pl-[18px]";

export function PeoplePage() {
  const { t, i18n } = useTranslation();
  const { user: me, refresh } = useSession();
  const [people, setPeople] = useState<Person[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<Person | "new" | null>(null);
  const [removing, setRemoving] = useState<Person | null>(null);

  const load = useCallback(() => {
    setFailed(false);
    get<{ users: Person[] }>("/api/users").then(
      (r) => setPeople(r.users),
      () => setFailed(true),
    );
  }, []);
  useEffect(load, [load]);

  const signIn = (p: Person) => t(p.authProvider === "local" ? "people.localAccount" : p.linked ? "people.linked" : "people.waiting");
  const seen = (p: Person) => (p.lastSeenAt ? formatDateTime(p.lastSeenAt, i18n.language) : t("people.neverSeen"));
  const q = query.trim().toLowerCase();
  const shown = people?.filter((p) => FILTERS[filter](p) && (!q || `${p.displayName ?? ""} ${p.username} ${p.email ?? ""}`.toLowerCase().includes(q)));

  return (
    <>
      <PageHeader
        title={t("people.title")}
        description={t("people.intro")}
        actions={
          <Button icon={<UserRoundPlus className="size-4" aria-hidden />} onClick={() => setEditing("new")}>
            {t("people.add")}
          </Button>
        }
      />
      {failed ? (
        <LoadFailed onRetry={load} />
      ) : !people || !shown ? (
        <Loading />
      ) : (
        <>
          <div className="mb-4 flex flex-wrap items-center gap-2.5">
            {(Object.keys(FILTERS) as Filter[]).map((f) => (
              <Pill key={f} on={filter === f} onClick={() => setFilter(f)}>
                {t(`people.filters.${f}`)} {people.filter(FILTERS[f]).length}
              </Pill>
            ))}
            <div className="relative ml-auto max-md:w-full md:w-64">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" aria-hidden />
              <Input type="search" aria-label={t("people.search")} placeholder={t("people.search")} value={query} onChange={(e) => setQuery(e.target.value)} className="h-10! pl-9" />
            </div>
          </div>
          <Card className="overflow-hidden">
            <table className="w-full border-separate border-spacing-0">
              <thead className="max-md:sr-only">
                <tr>
                  <th className={cx(TH, "md:w-[58%] lg:w-[40%]")}>{t("people.who")}</th>
                  <th className={cx(TH, "max-md:hidden")}>{t("people.may")}</th>
                  <th className={cx(TH, "max-lg:hidden")}>{t("people.signIn")}</th>
                  <th className={cx(TH, "max-xl:hidden")}>{t("people.lastSeen")}</th>
                  <th className={cx(TH, "w-px")}>
                    <span className="sr-only">{t("people.actions")}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {shown.map((p) => {
                  const name = p.displayName || p.username;
                  return (
                    <tr key={p.id} className="group">
                      <td className={TD}>
                        <div className="flex items-start gap-3 md:items-center">
                          <Avatar id={p.id} name={name} />
                          <div className="min-w-0 [overflow-wrap:anywhere]">
                            <p className="font-semibold">
                              {name}
                              {p.id === me?.id && <span className="font-normal text-muted"> ({t("people.you")})</span>}
                            </p>
                            {p.displayName && <p className="text-[13px] text-muted">{p.username}</p>}
                            <div className="mt-2 md:hidden">
                              <RoleChips roles={p.roles} />
                            </div>
                            <p className="mt-1.5 text-[13px] text-muted lg:hidden">{signIn(p)}</p>
                          </div>
                        </div>
                      </td>
                      <td className={cx(TD, "max-md:hidden")}>
                        <RoleChips roles={p.roles} />
                      </td>
                      <td className={cx(TD, "max-lg:hidden")}>{FILTERS.waiting(p) ? <Chip tone="warn">{signIn(p)}</Chip> : signIn(p)}</td>
                      <td className={cx(TD, "whitespace-nowrap text-muted max-xl:hidden")}>{seen(p)}</td>
                      <td className={cx(TD, "text-right whitespace-nowrap max-md:align-top")}>
                        <span className="inline-flex max-md:flex-col">
                          <IconButton label={t("people.edit", { name })} onClick={() => setEditing(p)}>
                            <Pencil className="size-4" aria-hidden />
                          </IconButton>
                          <IconButton label={t("people.remove", { name })} disabled={p.id === me?.id} className="disabled:invisible" onClick={() => setRemoving(p)}>
                            <Trash2 className="size-4" aria-hidden />
                          </IconButton>
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {shown.length === 0 && <p className="px-5 py-10 text-center text-muted">{t(q ? "people.noMatch" : "people.nobody")}</p>}
          </Card>
        </>
      )}

      {editing && (
        <PersonDialog
          person={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            load();
            void refresh(); // my own roles or the first password may have changed
          }}
        />
      )}
      {removing && (
        <ConfirmDialog
          title={t("people.remove", { name: removing.displayName || removing.username })}
          action={t("common.delete")}
          onClose={() => setRemoving(null)}
          onConfirm={async () => {
            await del(`/api/users/${removing.id}`);
            load();
          }}
        >
          {t(removing.authProvider === "entra" ? "people.removeHint" : "people.removeLocalHint")}
        </ConfirmDialog>
      )}
    </>
  );
}

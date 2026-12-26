import { Pencil, Search, Trash2, UserRoundPlus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { del, post, put } from "../api";
import { Avatar } from "../components/Avatar";
import { ConfirmDialog, Dialog, intoSight } from "../components/Dialog";
import { RoleChips } from "../components/RoleChips";
import { Alert, Button, Card, Chip, Field, IconButton, Input, LoadFailed, Loading, PageHeader, Pill, Tick, cx } from "../components/ui";
import { useErrorText } from "../errors";
import { currentLanguage, formatDateTime } from "../i18n";
import { useLive } from "../live";
import { ROLES, type Role } from "../roles";
import { useSession } from "../session";
import { useSaving } from "../useSaving";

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
  /** The mail server refuses their address, or a mail to it came back. */
  mailRefused: boolean;
}

/** Someone's roles as large tick boxes, each with what it allows. */
function RolePicker({ value, onChange }: { value: Role[]; onChange: (role: Role, on: boolean) => void }) {
  const { t } = useTranslation();
  return (
    <fieldset>
      <legend className="mb-1.5 font-semibold">{t("people.roles")}</legend>
      <div className="grid gap-2">
        {ROLES.map((r) => (
          <Tick key={r} checked={value.includes(r)} onChange={(on) => onChange(r, on)} label={t(`roles.${r}.name`)} description={t(`roles.${r}.hint`)} />
        ))}
      </div>
      <p className="mt-1.5 text-small text-muted">{t("people.rolesHint")}</p>
    </fieldset>
  );
}

function PersonDialog({ person, onClose, onSent }: { /** null: add someone. */ person: Person | null; onClose: () => void; /** Also when it failed: only the answer can have got lost. */ onSent: () => void }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const { sso } = useSession();
  const name = person && (person.displayName || person.username);
  const { busy, error, save } = useSaving({ title: t(person ? "people.edit" : "people.add", { name }), text: "sending.notDone" });
  const [local, setLocal] = useState(person?.authProvider === "local");
  const [username, setUsername] = useState(person?.username ?? "");
  /** What was typed and ticked here, and only that is sent. The rest follows the list: others can change it while this is open. */
  const [typed, setTyped] = useState<{ displayName?: string; email?: string }>({});
  const [ticked, setTicked] = useState<Partial<Record<Role, boolean>>>({});
  const roles = ROLES.filter((r) => ticked[r] ?? person?.roles.includes(r));
  const [password, setPassword] = useState("");
  const [mailWorks, setMailWorks] = useState(false);

  const submit = () =>
    save(async () => {
      // Microsoft knows the name and address of its own accounts; both are filled in at every sign-in.
      const details = local ? { displayName: typed.displayName?.trim(), email: typed.email?.trim(), password: password || undefined } : {};
      const sent = person
        ? put(`/api/users/${person.id}`, { roles: Object.keys(ticked).length > 0 ? roles : undefined, mailRefused: mailWorks ? false : undefined, ...details })
        : post("/api/users", { username: username.trim(), authProvider: local ? "local" : "entra", roles, language: currentLanguage(), ...details });
      await sent.finally(onSent);
      onClose();
    });

  return (
    <Dialog
      title={name ?? t("people.add")}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={
        <>
          <Button variant="secondary" disabled={busy} onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" loading={busy} disabled={!username.trim() || (!person && local && password.length < 10)}>
            {t(person ? "common.save" : "common.add")}
          </Button>
        </>
      }
    >
      <fieldset disabled={busy} className="min-w-0 space-y-5">
        {!!error && (
          <Alert ref={intoSight} tone="bad">
            {errorText(error)}
          </Alert>
        )}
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
              {(f) => <Input {...f} value={typed.displayName ?? person?.displayName ?? ""} autoComplete="off" onChange={(e) => setTyped({ ...typed, displayName: e.target.value })} />}
            </Field>
            {/* Without one, mail goes to the user name when that is an address. */}
            <Field label={t("account.email")} hint={!/@.+\../.test(username) && t("people.emailHint")} error={person?.mailRefused && typed.email === undefined && t("people.mailRefusedHint")} optional>
              {(f) => <Input {...f} type="email" value={typed.email ?? person?.email ?? ""} autoComplete="off" onChange={(e) => setTyped({ ...typed, email: e.target.value })} />}
            </Field>
            <Field label={t(person ? "account.newPassword" : "auth.password")} hint={t(person ? "people.keepPassword" : "account.passwordHint")} className="md:col-span-2">
              {(f) => <Input {...f} type="password" value={password} autoComplete="new-password" onChange={(e) => setPassword(e.target.value)} />}
            </Field>
          </div>
        )}
        {/* Another address begins without the mark by itself. */}
        {person?.mailRefused && typed.email === undefined && <Tick checked={mailWorks} onChange={setMailWorks} label={t("people.mailWorks")} description={t("people.mailWorksHint", { address: person.email ?? person.username })} />}
        <RolePicker value={roles} onChange={(role, on) => setTicked({ ...ticked, [role]: on })} />
        {!!person?.roles.length && roles.length === 0 && (
          <Alert ref={intoSight} tone="warn">
            {t("people.removeWork")}
          </Alert>
        )}
        {!person && (
          <button type="button" onClick={() => setLocal(!local)} className="min-h-6 text-left text-small font-semibold text-link underline underline-offset-3">
            {t(local ? "people.useMicrosoft" : "people.useLocal")}
          </button>
        )}
      </fieldset>
    </Dialog>
  );
}

type Filter = "all" | "withRole" | "waiting";
const FILTERS: Record<Filter, (p: Person) => boolean> = {
  all: () => true,
  withRole: (p) => p.roles.length > 0,
  waiting: (p) => !p.lastSeenAt,
};
const isLocalAdmin = (p: Person) => p.authProvider === "local" && p.roles.includes("admin");

const TH = "border-b border-line px-2.5 py-3 text-left text-xs font-semibold text-muted first:pl-[18px]";
const TD = "border-b border-line px-2.5 py-3 group-last:border-b-0 first:pl-[18px]";

export function PeoplePage() {
  const { t, i18n } = useTranslation();
  const { user: me, refresh } = useSession();
  const { data, error, refresh: load } = useLive<{ users: Person[] }>("/api/users");
  const people = data?.users;
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<Person | "new" | null>(null);
  const [removing, setRemoving] = useState<Person | null>(null);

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
      {!people || !shown ? (
        error ? <LoadFailed onRetry={load} /> : <Loading />
      ) : (
        <>
          <div className="mb-4 flex flex-wrap items-center gap-2.5">
            {(Object.keys(FILTERS) as Filter[]).map((f) => (
              <Pill key={f} on={filter === f} onClick={() => setFilter(f)}>
                {t(`people.filters.${f}`)} <span>{people.filter(FILTERS[f]).length}</span>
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
                          {/* Very large letters leave no room for it on a phone. */}
                          <Avatar id={p.id} name={name} className="size-9 text-xs max-[16rem]:hidden" />
                          <div className="min-w-0 [overflow-wrap:anywhere]">
                            <p className="font-semibold">
                              {name}
                              {p.id === me?.id && <span className="font-normal text-muted"> ({t("people.you")})</span>}
                            </p>
                            {p.displayName && <p className="text-small text-muted">{p.username}</p>}
                            {p.mailRefused && (
                              <Chip tone="bad" className="mt-1.5">
                                {t("people.mailRefused")}
                              </Chip>
                            )}
                            <div className="mt-2 md:hidden">
                              <RoleChips roles={p.roles} />
                            </div>
                            <p className="mt-1.5 text-small text-muted lg:hidden">{signIn(p)}</p>
                          </div>
                        </div>
                      </td>
                      <td className={cx(TD, "max-md:hidden")}>
                        <RoleChips roles={p.roles} />
                      </td>
                      <td className={cx(TD, "max-lg:hidden")}>{p.authProvider === "entra" && !p.linked ? <Chip tone="warn">{signIn(p)}</Chip> : signIn(p)}</td>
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
          person={editing === "new" ? null : (people?.find((p) => p.id === editing.id) ?? editing)}
          onClose={() => setEditing(null)}
          onSent={() => {
            void load();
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
            await del(`/api/users/${removing.id}`).finally(load);
          }}
        >
          {t(removing.authProvider === "entra" ? "people.removeHint" : "people.removeLocalHint")} {removing.roles.length > 0 && t("people.removeWork")}
          {isLocalAdmin(removing) && !people?.some((p) => p.id !== removing.id && isLocalAdmin(p)) && <strong className="mt-3 block">{t("people.removeLastLocal")}</strong>}
        </ConfirmDialog>
      )}
    </>
  );
}

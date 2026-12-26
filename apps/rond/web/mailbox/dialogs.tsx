import { Alert, Button, Dialog, Field, Input, Select, Tick, intoSight, post, useErrorText, useLive, useSaving } from "@rond/ui";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { Category, MailInPile, Mailbox, TicketList } from "../contract";
import { catchUp } from "../tickets/actions";
import { useNameOf } from "../tickets/parts";
import { isColleague, searched } from "./place";

interface Props {
  mail: MailInPile;
  mailbox: Mailbox;
  /** Of this mail. */
  url: string;
  onClose: () => void;
  onPlaced: (ticketId: number, /** What to say about it: a key of the texts. */ text: string) => Promise<void>;
}

interface User {
  id: number;
  username: string;
  displayName: string | null;
  email: string | null;
}
/** Somebody's id, or "new" for the sender, who has no account yet. */
type Who = number | "new" | null;

/** Whose words these are: who has the address, as long as nobody picks somebody else. */
function useWho(mail: MailInPile, { domains }: Mailbox) {
  const { person, address } = mail.sender;
  // With `unknown` Rond has tried to make that account already, and a `bounce` comes from a program of Microsoft.
  const mayBeNew = !person && !["unknown", "bounce"].includes(mail.reason) && isColleague(address, domains);
  const [value, onChange] = useState<Who>(person?.id ?? (mayBeNew ? "new" : null));
  /** What to send: nobody when it is the sender. */
  const personId = value === "new" || value === person?.id ? undefined : value;
  return { field: { mail, value, onChange, mayBeNew }, personId };
}

function WhoField({ label, hint, mail, value, onChange, mayBeNew }: { label: string; hint: ReactNode; mail: MailInPile; value: Who; onChange: (who: Who) => void; mayBeNew: boolean }) {
  const { t, i18n } = useTranslation();
  const users = useLive<{ users: User[] }>("/api/users").data?.users;
  const people = useMemo(
    () => (users ?? []).map((u) => ({ id: u.id, name: u.displayName || u.username, address: u.email ?? u.username })).sort((a, b) => a.name.localeCompare(b.name, i18n.language)),
    [users, i18n.language],
  );
  const { address, person } = mail.sender;
  return (
    <Field label={label} hint={hint}>
      {(f) => (
        <Select {...f} required value={value ?? ""} onChange={(e) => onChange(e.target.value === "new" ? "new" : Number(e.target.value))}>
          <option value="" disabled>
            {t("ticket.pickPerson")}
          </option>
          {mayBeNew && <option value="new">{t("mailbox.newPerson", { address })}</option>}
          {person && !users && <option value={person.id}>{person.name}</option>}
          {people.map(({ id, name, address }) => (
            <option key={id} value={id}>
              {name === address ? name : `${name} (${address})`}
            </option>
          ))}
        </Select>
      )}
    </Field>
  );
}

/** Asks what is needed before a mail goes into a ticket. */
function PlaceDialog({ title, action, mail, ready, save, onClose, children }: { title: string; action: string; mail: MailInPile; ready: boolean; save: () => Promise<void>; onClose: () => void; children: ReactNode }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const subject = mail.subject || t("mailbox.pile.noSubject");
  const saving = useSaving({ title: subject, text: "sending.notDone" });
  const { busy, error } = saving;
  return (
    <Dialog
      title={title}
      busy={busy}
      onClose={onClose}
      onSubmit={() => ready && void saving.save(() => save().catch(catchUp).then(onClose))}
      footer={
        <>
          <Button variant="secondary" disabled={busy} onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" loading={busy} disabled={!ready}>
            {action}
          </Button>
        </>
      }
    >
      <fieldset disabled={busy} className="min-w-0 space-y-5">
        <p className="font-semibold [overflow-wrap:anywhere]">{subject}</p>
        {children}
        {!!error && (
          <Alert ref={intoSight} tone="bad">
            {errorText(error)}
          </Alert>
        )}
      </fieldset>
    </Dialog>
  );
}

export function ReportDialog({ mail, mailbox, url, onClose, onPlaced }: Props) {
  const { t } = useTranslation();
  const nameOf = useNameOf();
  const { field, personId } = useWho(mail, mailbox);
  const category = useLive<{ categories: Category[] }>("/api/categories").data?.categories.find((c) => c.id === mailbox.categoryId);
  const save = async () => {
    const { ticketId } = await post<{ ticketId: number }>(`${url}/ticket`, { personId });
    void onPlaced(ticketId, "mailbox.made");
  };
  return (
    <PlaceDialog title={t("mailbox.reportTitle")} action={t("mailbox.report")} mail={mail} ready={personId !== null} save={save} onClose={onClose}>
      <WhoField label={t("mailbox.whose")} hint={t("mailbox.reportHint")} {...field} />
      {category && <p>{t("mailbox.categoryHint", { category: nameOf(category.name) })}</p>}
    </PlaceDialog>
  );
}

/** Which ticket: where the mail seems to belong, an open one, or with a search also one that is done. */
export function AddDialog({ mail, mailbox, url, onClose, onPlaced }: Props) {
  const { t } = useTranslation();
  const { field, personId } = useWho(mail, mailbox);
  const [ticketId, setTicketId] = useState(mail.ticket?.id ?? null);
  const [query, setQuery] = useState("");
  /** What the server is asked for: not every letter on its way there. */
  const [asked, setAsked] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setAsked(query.trim()), 300);
    return () => clearTimeout(timer);
  }, [query]);
  const open = useLive<TicketList>("/api/tickets").data?.tickets;
  const done = useLive<TicketList>(asked ? `/api/tickets/done?q=${encodeURIComponent(asked)}` : null).data?.tickets;
  const tickets = searched({ query, suggested: mail.ticket, open: open ?? [], done: done ?? [], sender: mail.sender.person?.id ?? null, chosen: ticketId });
  const save = async () => {
    const { note } = await post<{ note: boolean }>(`${url}/add`, { ticketId, personId });
    void onPlaced(ticketId!, note ? "mailbox.addedNote" : "mailbox.added");
  };
  return (
    <PlaceDialog title={t("mailbox.addTitle")} action={t("mailbox.add")} mail={mail} ready={ticketId !== null && personId !== null} save={save} onClose={onClose}>
      <fieldset className="min-w-0 space-y-2.5">
        <Field label={t("mailbox.which")} hint={t("mailbox.whichHint")}>
          {(f) => <Input {...f} type="search" value={query} onChange={(e) => setQuery(e.target.value)} />}
        </Field>
        <div role="radiogroup" aria-label={t("mailbox.which")} className="grid gap-2">
          {tickets.map(({ id, title }) => (
            <Tick key={id} group="ticket" checked={id === ticketId} onChange={() => setTicketId(id)} label={title} description={t("mailbox.ticket", { id })} />
          ))}
        </div>
        {open && tickets.length === 0 && (
          <p role="status" className="text-small text-muted">
            {t("tickets.noMatch")}
          </p>
        )}
      </fieldset>
      <WhoField label={t("mailbox.whoSays")} hint={t(mail.reason === "empty" ? "mailbox.addEmpty" : "mailbox.addHint")} {...field} />
    </PlaceDialog>
  );
}

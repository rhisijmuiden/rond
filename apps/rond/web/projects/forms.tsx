import { Alert, Button, ConfirmDialog, Field, Input, Pill, Select, Switch, Textarea, Tick, del, patch, post, put, useSession } from "@rond/ui";
import { ArrowDown, ArrowUp } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { KINDS, type Days, type Kind, type Person, type Project, type ProjectRow, type Subtask } from "../../shared/projects/contract";
import type { Column } from "../../shared/projects/places";
import { MAX } from "../tickets/answer";
import { useColleagues } from "../tickets/dialogs";
import { ABOUT, DayFields, Form, NAME, checked, sameDays } from "./form";
import { isSaved, peopleOf } from "./rows";
import { change, projectUrl } from "./store";

/** A name is enough: ten seconds. Who sees it is the one thing that cannot be taken back later, so that is here too. */
export function NewProject({ column, onClose, onMade }: { column: Column; onClose: () => void; onMade: (id: number) => void }) {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const [visible, setVisible] = useState(true);
  const [missing, setMissing] = useState(false);
  const work = () => {
    setMissing(!name.trim());
    return name.trim() ? () => post<Project>("/api/projects", { name: name.trim(), column, hidden: !visible }) : null;
  };
  return (
    <Form title={t("projects.new.title", { column: t(`projects.column.${column}`) })} action={t("projects.new.make")} onClose={onClose} work={work} onDone={(project) => onMade(project!.id)}>
      <Field label={t("projects.new.name")} hint={t("projects.new.hint")} error={missing && t("projects.needName")}>
        {(f) => <Input {...f} value={name} maxLength={NAME} placeholder={t("projects.new.example")} onChange={(e) => (setName(e.target.value), setMissing(false))} />}
      </Field>
      <Switch checked={visible} onChange={setVisible} label={t("projects.visible")} description={t(visible ? "projects.visibleText" : "projects.hiddenText")} />
    </Form>
  );
}

/** Only what is not the same any more, so nobody undoes what somebody else did meanwhile. */
const changed = <T extends object>(before: T, now: T) => Object.fromEntries(Object.entries(now).filter(([key, value]) => before[key as keyof T] !== value)) as Partial<T>;
const some = (fields: object) => Object.keys(fields).length > 0;
const once = (people: Person[]) => [...new Map(people.map((one) => [one.id, one])).values()];

export function EditProject({ project: p, onClose, onGone }: { project: ProjectRow; onClose: () => void; onGone: () => void }) {
  const { t } = useTranslation();
  const { user } = useSession();
  const [before] = useState(p);
  const [was] = useState(() => new Set(peopleOf(p).map((one) => one.id)));
  const [name, setName] = useState(p.name);
  const [about, setAbout] = useState(p.about);
  const [days, setDays] = useState<Days>({ start: p.start, end: p.end });
  const [on, setOn] = useState(was);
  const [wrong, setWrong] = useState<string | null>(null);
  const [gone, setGone] = useState(false);
  const [missing, setMissing] = useState(false);
  const staff = once([...useColleagues(true, user!.id), ...peopleOf(p)]);
  const url = projectUrl(p.id);
  const work = () => {
    const now = checked(days);
    setWrong(now.wrong);
    setMissing(!name.trim());
    if (now.wrong !== null || !name.trim()) return null;
    const join = [...on].filter((id) => !was.has(id));
    const leave = [...was].filter((id) => !on.has(id));
    const fields = { ...changed({ name: before.name, about: before.about }, { name: name.trim(), about: about.trim() }), ...(join.length && { join }), ...(leave.length && { leave }) };
    return async () => {
      const answer = some(fields) ? await patch<Project>(url, fields) : null;
      return sameDays(before, now.days) ? answer : await put<Project>(`${url}/days`, { ...now.days, along: false });
    };
  };
  return (
    <Form title={t("projects.form.title")} onClose={onClose} work={work}>
      <Field label={t("projects.form.name")} error={missing && t("projects.needName")}>{(f) => <Input {...f} value={name} maxLength={NAME} onChange={(e) => setName(e.target.value)} />}</Field>
      <Field label={t("projects.form.about")} hint={t("projects.form.aboutHint")} optional>{(f) => <Textarea {...f} value={about} maxLength={ABOUT} onChange={(e) => setAbout(e.target.value)} />}</Field>
      <DayFields days={days} onDays={(d) => (setDays(d), setWrong(null))} error={wrong && t(wrong)} />
      <fieldset>
        <legend className="font-semibold">{t("projects.form.who")}</legend>
        <p className="mb-2.5 text-small text-muted">{t("projects.form.whoHint")}</p>
        <div className="grid gap-2 sm:grid-cols-2">
          {staff.map((one) => {
            const open = p.subtasks.filter((s) => s.person?.id === one.id && !s.done);
            const ticket = open.some((s) => s.ticket);
            const is = on.has(one.id);
            const set = (yes: boolean) => setOn((now) => new Set(yes ? [...now, one.id] : [...now].filter((id) => id !== one.id)));
            return <Tick key={one.id} checked={is || ticket} onChange={(yes) => !ticket && set(yes)} label={one.name} description={ticket ? t("projects.form.byTicket") : open.length ? t(is ? "projects.form.has" : "projects.form.frees", { count: open.length }) : undefined} />;
          })}
        </div>
      </fieldset>
      {p.can.erase && <div className="border-t border-line pt-4"><Button variant="secondary" className="text-bad" onClick={() => setGone(true)}>{t("projects.form.delete")}</Button></div>}
      {gone && (
        <ConfirmDialog title={t("projects.form.deleteTitle", { name: p.name })} action={t("projects.form.delete")} onClose={() => setGone(false)} onConfirm={async () => (await change({ call: async () => (await del(url), { gone: p.id }) }), onGone())}>
          {t("projects.form.deleteText")}
        </ConfirmDialog>
      )}
    </Form>
  );
}

export function EditSubtask({ project: p, subtask: s, onClose, onLost }: { project: ProjectRow; subtask: Subtask; onClose: () => void; onLost: (error: unknown) => void }) {
  const { t } = useTranslation();
  const { user } = useSession();
  const others = p.subtasks.filter((one) => one.id !== s.id && isSaved(one));
  const total = others.length + 1;
  const [before] = useState({ ...s, at: p.subtasks.indexOf(s) });
  const [name, setName] = useState(s.name);
  const [kind, setKind] = useState<Kind>(s.kind);
  const [who, setWho] = useState(s.person?.id ?? 0);
  const [days, setDays] = useState<Days>({ start: s.start, end: s.end });
  const [to, setPlace] = useState(before.at);
  const place = Math.min(to, total - 1);
  const [wrong, setWrong] = useState<string | null>(null);
  const [gone, setGone] = useState(false);
  const [missing, setMissing] = useState(false);
  // Only a lead gives somebody else something to do.
  const me = { id: user!.id, name: user!.displayName || user!.username };
  const team = useColleagues(p.can.lead, me.id);
  const people = once([...(p.can.lead ? team : [me]), ...(before.person ? [before.person] : []), ...(s.person ? [s.person] : [])]);
  const url = `${projectUrl(p.id)}/subtasks/${s.id}`;
  const work = () => {
    const now = checked(days);
    setWrong(now.wrong);
    setMissing(!name.trim());
    if (now.wrong !== null || !name.trim()) return null;
    const person = s.ticket || who === (before.person?.id ?? 0) ? {} : { personId: who || null };
    const fields = { ...changed({ name: before.name, kind: before.kind }, { name: name.trim(), kind }), ...person, ...(!sameDays(before, now.days) && now.days) };
    const after = others[place - 1]?.id ?? null;
    return async () => {
      const answer = some(fields) ? await patch<Project>(url, fields) : null;
      return to === before.at ? answer : await put<Project>(`${url}/place`, { after });
    };
  };
  return (
    <Form title={t("projects.subtask.title")} onClose={onClose} onLost={onLost} work={work}>
      <Field label={t("projects.subtask.name")} error={missing && t("projects.needName")}>{(f) => <Input {...f} value={name} maxLength={NAME} onChange={(e) => setName(e.target.value)} />}</Field>
      {s.ticket ? (
        <div>
          <p className="font-semibold"><Link to={`/tickets/${s.ticket.id}`} className="text-link underline underline-offset-3">{t("projects.subtask.ticket", { id: s.ticket.id })}</Link></p>
          <p className="text-small text-muted">{t("projects.subtask.ticketText")}</p>
        </div>
      ) : (
        <Field label={t("projects.subtask.who")}>
          {(f) => <Select {...f} value={who} onChange={(e) => setWho(Number(e.target.value))}><option value={0}>{t("projects.subtask.nobody")}</option>{people.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}</Select>}
        </Field>
      )}
      <div role="group" aria-label={t("projects.subtask.kind")}>
        <p className="mb-1.5 font-semibold">{t("projects.subtask.kind")}</p>
        <div className="flex flex-wrap gap-1.5">{KINDS.map((k) => <Pill key={k} on={k === kind} onClick={() => setKind(k)} className="min-h-11">{t(`projects.subtask.kinds.${k}`)}</Pill>)}</div>
      </div>
      <DayFields days={days} onDays={(d) => (setDays(d), setWrong(null))} error={wrong && t(wrong)} />
      {total > 1 && (
        <div className="flex flex-wrap items-center gap-2 border-t border-line pt-4">
          <div className="min-w-0 flex-1 basis-40"><p className="font-semibold">{t("projects.subtask.place")}</p><p aria-live="polite" className="text-small text-muted">{t("projects.subtask.placeText", { place: place + 1, total })}</p></div>
          <div className="flex gap-2">
            <Button variant="secondary" icon={<ArrowUp className="size-4.5" aria-hidden />} aria-disabled={place === 0 || undefined} className="aria-disabled:opacity-40" onClick={() => setPlace(Math.max(0, place - 1))}>{t("projects.subtask.up")}</Button>
            <Button variant="secondary" icon={<ArrowDown className="size-4.5" aria-hidden />} aria-disabled={place === total - 1 || undefined} className="aria-disabled:opacity-40" onClick={() => setPlace(Math.min(total - 1, place + 1))}>{t("projects.subtask.down")}</Button>
          </div>
        </div>
      )}
      <div className="border-t border-line pt-4"><Button variant="secondary" className="text-bad" onClick={() => setGone(true)}>{t("projects.subtask.delete")}</Button></div>
      {gone && (
        <ConfirmDialog title={t("projects.subtask.deleteTitle", { name: s.name })} action={t("common.delete")} onClose={() => setGone(false)} onConfirm={async () => (await change({ call: () => del<Project>(url) }), onClose())}>
          {t("projects.subtask.deleteText")} {s.ticket && t("projects.subtask.deleteTicket")}
        </ConfirmDialog>
      )}
    </Form>
  );
}

export function FinishProject({ project: p, onClose }: { project: ProjectRow; onClose: () => void }) {
  const { t } = useTranslation();
  const [word, setWord] = useState("");
  const open = p.subtasks.filter((s) => !s.done);
  const body = word.trim();
  return (
    <Form title={t("projects.finishTitle", { name: p.name })} action={t("projects.finish")} onClose={onClose} work={() => () => put<Project>(`${projectUrl(p.id)}/done`, { done: true, ...(body && { body, ...(p.hidden && { staffOnly: true }) }) })}>
      {open.length > 0 && <Alert tone="warn">{t("projects.finishOpen", { count: open.length })} {open.some((s) => s.ticket) && t("projects.finishTickets")}</Alert>}
      <p>{t("projects.finishText")}</p>
      <Field label={t("projects.finishWord")} hint={t("projects.finishWordHint")} optional>{(f) => <Textarea {...f} value={word} maxLength={MAX} onChange={(e) => setWord(e.target.value)} />}</Field>
    </Form>
  );
}

/** Before everybody can read it: what they will read. */
export function ShowProject({ project: p, onClose }: { project: ProjectRow; onClose: () => void }) {
  const { t } = useTranslation();
  return (
    <Form title={t("projects.showTitle", { name: p.name })} action={t("projects.show")} onClose={onClose} work={() => () => patch<Project>(projectUrl(p.id), { hidden: false })}>
      <p>{t("projects.showText")}</p>
      {p.subtasks.length > 0 && <ul className="list-disc space-y-1 pl-5 font-semibold marker:text-muted">{p.subtasks.map((s) => <li key={s.id}>{s.name}</li>)}</ul>}
      {p.comments > 0 && <p>{t("projects.showTalk")}</p>}
    </Form>
  );
}

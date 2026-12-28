import { Button, Field, Input, Select, post } from "@rond/ui";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import type { Project, ProjectRow } from "../../shared/projects/contract";
import { COLUMNS } from "../../shared/projects/places";
import type { Ticket } from "../contract";
import { Form, NAME } from "./form";
import { projectUrl, useProjects } from "./store";

/** Everybody may read the name, so the words of the reporter are never filled in. */
function AddTicket({ ticket: { id, title }, projects, onClose }: { ticket: Ticket; projects: ProjectRow[]; onClose: () => void }) {
  const { t } = useTranslation();
  const [to, setTo] = useState(0);
  const [name, setName] = useState("");
  const [missing, setMissing] = useState(false);
  const project = projects.find((p) => p.id === to);
  const work = () => {
    setMissing(!project || !name.trim());
    return project && name.trim() ? () => post<Project>(`${projectUrl(to)}/subtasks`, { name: name.trim(), ticketId: id }) : null;
  };
  return (
    <Form title={t("projects.ticket.title")} action={t("projects.ticket.send")} onClose={onClose} work={work}>
      <Field label={t("projects.ticket.which")} error={missing && !project && t("projects.ticket.pick")}>
        {(f) => (
          <Select {...f} value={project ? to : 0} onChange={(e) => setTo(Number(e.target.value))}>
            <option value={0} disabled>{t("projects.ticket.pick")}</option>
            {COLUMNS.map((c) => ({ c, here: projects.filter((p) => p.column === c) })).map(({ c, here }) => here.length > 0 && <optgroup key={c} label={t(`projects.column.${c}`)}>{here.map((p) => <option key={p.id} value={p.id}>{p.hidden ? t("projects.ticket.hiddenOne", { name: p.name }) : p.name}</option>)}</optgroup>)}
          </Select>
        )}
      </Field>
      <div>
        <p className="mb-3 rounded-md bg-surface-2 px-3.5 py-2.5 text-small">{t("projects.ticket.called", { title })}</p>
        <Field label={t("projects.ticket.name")} hint={t(project?.hidden ? "projects.ticket.nameHintStaff" : "projects.ticket.nameHint")} error={missing && !name.trim() && t("projects.needName")}>
          {(f) => <Input {...f} value={name} maxLength={NAME} onChange={(e) => setName(e.target.value)} />}
        </Field>
      </div>
    </Form>
  );
}

/** In a ticket, for staff: the project that it is in, or the button to put it in one. */
export function InProject({ ticket }: { ticket: Ticket }) {
  const { t } = useTranslation();
  const { projects = [], done } = useProjects({ done: true });
  const [open, setOpen] = useState(false);
  const project = [...projects, ...done].find((p) => p.subtasks.some((s) => s.ticket?.id === ticket.id));
  const mine = projects.filter((p) => p.can.change);
  if (project)
    return (
      <p className="mt-3 text-center text-small text-muted [overflow-wrap:anywhere]">
        {t("projects.ticket.in", { name: "" })}
        <Link to={`/projects?open=${project.id}`} className="font-semibold text-link underline underline-offset-3">{project.name}</Link>
      </p>
    );
  if (ticket.status === "done" || !mine.length) return null;
  return (
    <>
      <Button variant="secondary" className="mt-2.5 w-full" onClick={() => setOpen(true)}>{t("projects.ticket.add")}</Button>
      {open && <AddTicket ticket={ticket} projects={mine} onClose={() => setOpen(false)} />}
    </>
  );
}

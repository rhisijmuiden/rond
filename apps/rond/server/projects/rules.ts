import { HttpError, hasRole, isStaff, type Platform, type SessionUser } from "@rond/platform";
import type { FastifyInstance } from "fastify";
import type { Can, ProjectRow } from "../../shared/projects/contract.js";

type Who = Pick<SessionUser, "id" | "roles">;

/** Who may know that a project exists. The only place that decides it. Whoever may not gets the answer of a number that does not exist. */
export const maySee = (user: Who, project: { hidden: boolean }) => !project.hidden || isStaff(user);

/** What somebody can do now. `project` as this person gets to see it. */
export function can(user: Who, project: Pick<ProjectRow, "doneAt" | "people" | "subtasks">): Can {
  const [staff, lead, open] = [isStaff(user), hasRole(user, "lead"), project.doneAt === null];
  const me = (person: { id: number } | null) => person?.id === user.id;
  const added = project.people.some(me);
  return {
    vote: open,
    tick: open && staff,
    // Also who did one: otherwise ticking off the last one takes the right away.
    change: open && (lead || (staff && (added || project.subtasks.some((s) => me(s.person))))),
    lead,
    leave: open && staff && (added || project.subtasks.some((s) => me(s.person) && !s.done && !s.ticket)),
    erase: hasRole(user, "admin"),
  };
}

/** Why somebody who sees the project cannot do this, or null. `whenDone`: this can also be done with a finished project. */
export function refusal(action: keyof Can, project: ProjectRow, user: Who, whenDone = false): HttpError | null {
  // Whoever is off it already and presses again did nothing wrong.
  const may = action === "leave" ? isStaff(user) : can(user, { ...project, doneAt: null })[action];
  if (!may) return new HttpError(403, "forbidden");
  return project.doneAt !== null && !whenDone ? new HttpError(409, "project_done") : null;
}

/** One line in the log for every change. Ids only: the log is no place for the name of a hidden project. Nor for who voted: nobody gets to see that. */
export function logProjects(scope: FastifyInstance, { ctx: { log } }: Platform) {
  scope.addHook("onSend", async (req, reply) => {
    if (req.method === "GET" || req.method === "HEAD") return;
    const path = req.url.split("?")[0]!;
    log.info({ ...(!/\/vote\/?$/.test(path) && { user: req.user?.id }), method: req.method, path, status: reply.statusCode }, "a change in the projects");
  });
}

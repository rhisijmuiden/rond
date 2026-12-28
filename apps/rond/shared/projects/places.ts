export const COLUMNS = ["now", "next", "later"] as const;
export type Column = (typeof COLUMNS)[number];

/** Where a project goes: into this column, right after that project, or on top. Also what the server is asked. */
export interface Move {
  id: number;
  column: Column;
  after: number | null;
}
type Placed = { id: number; column: Column };

/** The projects with one of them in another place. When the one before it has just gone elsewhere, it comes at the end. */
export function moved<P extends Placed>(projects: P[], { id, column, after }: Move): P[] {
  const project = projects.find((p) => p.id === id);
  if (!project) return projects;
  const others = projects.filter((p) => p.id !== id);
  const at = after === null ? others.findIndex((p) => p.column === column) : others.findIndex((p) => p.id === after && p.column === column) + 1;
  others.splice(at > 0 || (at === 0 && after === null) ? at : others.length, 0, project.column === column ? project : { ...project, column });
  return others;
}

/** To another column, at the place that is closest: the bottom of one that comes before, the top of one that comes after. */
export function into(projects: Placed[], id: number, column: Column): Move {
  const from = projects.find((p) => p.id === id)!.column;
  const before = COLUMNS.indexOf(column) < COLUMNS.indexOf(from);
  return { id, column, after: (before && projects.filter((p) => p.column === column).at(-1)?.id) || null };
}

/** One place up or down. Above the top of a column comes the bottom of the one before it: together they are one order. */
export function step(projects: Placed[], id: number, by: -1 | 1): Move | null {
  const { column } = projects.find((p) => p.id === id)!;
  const mine = projects.filter((p) => p.column === column).map((p) => p.id);
  const to = mine.indexOf(id) + by;
  if (to >= 0 && to < mine.length) return { id, column, after: (by < 0 ? mine[to - 1] : mine[to]) ?? null };
  const next = COLUMNS[COLUMNS.indexOf(column) + by];
  return next ? into(projects, id, next) : null;
}

/** A place where a card can come, and where its top left corner is then. */
export interface Place {
  column: Column;
  after: number | null;
  x: number;
  y: number;
}

/** The place that is closest to a card at x, y: first the column, then the height. Next to each other or below each other makes no difference. */
export const closest = (places: Place[], x: number, y: number) => {
  const far = (p: Place) => Math.abs(p.x - x) * 1e5 + Math.abs(p.y - y);
  return places.reduce((best, p) => (far(p) < far(best) ? p : best));
};

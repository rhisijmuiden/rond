import { HttpError, type Db } from "@rond/platform";
import type { SoftwareName } from "../../shared/software/contract.js";

/** Looks up what something is about. null for no id. */
export function softwareNames(db: Db): (id: number | null) => SoftwareName | null {
  const rows = db.prepare("SELECT id, name, icon FROM software").all() as unknown as SoftwareName[];
  const found = new Map(rows.map(({ id, name, icon }) => [id, { id, name, icon }]));
  return (id) => found.get(id ?? 0) ?? null;
}

/** Nothing new can be about software that is put away or deleted. */
export function mustBeInUse(db: Db, id: number) {
  if (!db.prepare("SELECT 1 FROM software WHERE id = ? AND archived = 0").get(id)) throw new HttpError(400, "software_unknown");
}

import type { TeamWorkEnded } from "../../shared/team-work.ts";
import type { RuntimeStore } from "./store.ts";
import type { Assignment } from "./types.ts";

/** #4421: the end of a piece of work, written on the work label of each of
 * these rows (display only: nothing is stopped, lineage and outcomes never
 * read it). Answers the rows written. */
export function endWorkRows(store: Pick<RuntimeStore, "get" | "update">, ids: readonly string[], ended: TeamWorkEnded): Assignment[] {
  const rows: Assignment[] = [];
  for (const id of new Set(ids)) {
    const row = store.get(id);
    if (!row) continue;
    const next: Assignment = { ...row, work: { ...row.work, ended } };
    store.update(next);
    rows.push(next);
  }
  return rows;
}

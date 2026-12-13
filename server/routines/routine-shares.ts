import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { writeFileAtomic } from "../atomic.ts";

export interface RoutineShares {
  list(id: string, owner: string): string[];
  change(id: string, owner: string, person: string, grant: boolean): void;
}

// Keep invitations out of copied routines, live frames and exported definitions.
export function routineShares(directory: string): RoutineShares {
  const file = join(directory, "routine-shares.json");
  const schema = z.array(z.object({ id: z.string(), owner: z.string(), person: z.string() }));
  let rows = existsSync(file) ? schema.parse(JSON.parse(readFileSync(file, "utf8"))) : [];
  return {
    list(id, owner) {
      return rows.filter(row => row.id === id && row.owner === owner).map(row => row.person);
    },
    change(id, owner, person, grant) {
      const next = rows.filter(row => row.id !== id || (row.owner === owner && row.person !== person));
      if (grant) next.push({ id, owner, person });
      writeFileAtomic(file, JSON.stringify(next), { mode: 0o600 });
      rows = next;
    },
  };
}

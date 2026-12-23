// The routine rule of a server of one person, for unit tests: every routine
// is theirs (server/routines/routine-asker.ts).
import { createRoutineAsker } from "../routines/routine-asker.ts";

export const onePersonRoutines = createRoutineAsker({ organization: () => false, mayRunRoutinesOf: () => true, mayRunNow: () => true });

// One routine or one run asked for by itself (upstream #8814). The lists are asked for often, a server holds up to
// two thousand runs, and many callers only want one entry: each of those used to build the whole list (every
// routine's health, or every run sorted and copied) to pick one out of it, some once per frame, request or busy
// thread. A caller that wants one asks for that one here and gets exactly what the list has under that id.
// No import on purpose: the routine manager itself reads `runHeldById` here.

/** The run `listRuns()` lists first under this id, without listing them: the one scheduled latest, and of two
 * scheduled for the same moment the one held first. */
export function runHeldById<T extends { id: string; scheduledFor: number }>(runs: readonly T[], id: string): T | undefined {
  let found: T | undefined;
  for (const run of runs) if (run.id === id && (!found || run.scheduledFor > found.scheduledFor)) found = run;
  return found;
}

type Manager<R, Extra> = ({ listRoutines(): R[] } & Partial<Extra>) | null | undefined;

/** The routine `listRoutines()` has under this id, exactly as it gives it (a copy, with its health), without the rest
 * of the list worked out. A manager without the one-routine look-up (a test's stand-in) is asked for its list. */
export function listedRoutine<R extends { id: string }>(manager: Manager<R, { listedRoutine(id: string): R | undefined }>, id: string): R | undefined {
  if (!manager) return undefined;
  return manager.listedRoutine ? manager.listedRoutine(id) : manager.listRoutines().find((routine) => routine.id === id);
}

/** The first routine the test passes, as `listRoutines().find(test)` gives it. The test is put to the routine as it is
 * held, so it may only read what the routine itself says (never its health) and change nothing. */
export function listedRoutineWhere<R>(manager: Manager<R, { listedRoutineWhere(test: (held: Readonly<R>) => boolean): R | undefined }>, test: (held: Readonly<R>) => boolean): R | undefined {
  if (!manager) return undefined;
  return manager.listedRoutineWhere ? manager.listedRoutineWhere(test) : manager.listRoutines().find(test);
}

/** The run `listRuns()` has under this id, a copy as it gives, without every run sorted and copied to find it. */
export function listedRun<Run extends { id: string }>(manager: { listRuns(): Run[]; listedRun?(id: string): Run | undefined } | null | undefined, id: string): Run | undefined {
  if (!manager) return undefined;
  return manager.listedRun ? manager.listedRun(id) : manager.listRuns().find((run) => run.id === id);
}

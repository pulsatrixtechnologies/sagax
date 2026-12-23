// @ts-nocheck
/** The routine consent end and the run-now parties / in-flight run facts.
 * Pure move from server/index.ts, host through getHost like the leaves. */
export type Host = Record<string, any>;

export function createRoutineRunFacts(getHost: () => Host): any {
  const host = getHost;
  /** Slice 6: a person's routine delegation ended. Only a person Perspicax
   * put out pauses their routines; an ended family is issued again at the next
   * run or sign-in (2026-10-08). */
  function routineConsentEnded(principalId, reason) {
    host().perspicaxMcp?.forgetPrincipal(principalId);
    host().routineAudit("routine_delegation.ended", principalId, { reason });
    if (reason === "person_out") host().routines?.suspendFor(principalId, reason, (routine) => host().effectiveRunAs({ botId: routine.botId }));
  }
  /** The same rule for the person a bot speaks for (run_routine): there is no
   * session, so their own admin role and permissions decide. Nobody speaking is
   * refused on an organization server. */
  function routineRunNowParties(routine) {
    const bot = host().store.bot(routine.botId);
    const botOwner = bot ? host().effectiveBotOwner(bot) : undefined;
    const runAs = host().effectiveRunAs(routine);
    return { ...(botOwner ? { botOwner } : {}), ...(runAs ? { runAs } : {}) };
  }
  /** That run, the newest first. */
  function routineInFlightRun(routineId) {
    return (host().routines?.listRuns() ?? []).find((run) => run.routineId === routineId && ["queued", "running", "waiting"].includes(run.status));
  }
  /** Whether a run of this routine is queued, running or waiting. */
  function routineRunInFlight(routineId) {
    return routineInFlightRun(routineId) !== undefined;
  }
  return { routineConsentEnded, routineRunNowParties, routineInFlightRun, routineRunInFlight };
}

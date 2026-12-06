// @ts-nocheck
/** settleDirectFollowup (#1388). Pure move from server/index.ts. */
export type Host = Record<string, any>;

export function createSettleDirectFollowup(getHost: () => Host): any {
const INTERRUPTED: DirectTurnOutcome = { ok: false, text: "The coordinated turn was interrupted" };

/** `turnEnded`: the turn itself completed with `given` (the runtime's
 * turn.completed, or its completion read before the dispatch answered). */
function settleDirectFollowup(generation: string | undefined, given?: DirectTurnOutcome, turnEnded = false) {
  const host = getHost();

  if (!generation) return;
  if (given?.limitTakeover) {
    const { limitTakeover, ...failed } = given;
    void limitTakeover.then((taken) => {
      if (taken) {
        host.directCoordinationSettlers.delete(generation);
        host.directFollowupSettlers.delete(generation);
      } else {
        settleDirectFollowup(generation, failed, turnEnded);
      }
    }).catch(host.reportBackgroundError);
    return;
  }
  // A completed turn settles twice: its own end first, then the plain end
  // of the generation. The second pass is what ends a root this turn only
  // continued (the same request sent again after a usage limit,
  // coordinator.continueRoot): without it that root stays open and its
  // teammates' results never resume the requester (#6365 folded the two).
  if (given && turnEnded) host.settleDirectCoordination(generation, given);
  host.settleDirectCoordination(generation, given && !turnEnded ? given : INTERRUPTED);
  const pending = host.directFollowupSettlers.get(generation);
  if (!pending) return;
  host.directFollowupSettlers.delete(generation);
  // Failure/Stop can precede the adapter's terminal event. Quarantine only
  // this generation's bound ids, including after the watchdog frees its slot.
  for (const turnId of host.directFollowupTurns.deleteGeneration(pending.threadId, generation)) host.retireProviderTurn(turnId);
  pending.settle?.();

}
  return settleDirectFollowup;
}

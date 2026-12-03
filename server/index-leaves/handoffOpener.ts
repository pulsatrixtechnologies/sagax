import type { HandoffOpener } from "../coordinator.ts";
import { externalRuntimeRunId } from "../external-runtime.ts";
import type { InternalCapability } from "../index-types.ts";
import type { RoutineRun } from "../routines/routines.ts";

interface HandoffOpenerDeps {
  activeRoutineRunForThread(threadId: string): RoutineRun | null;
  cloudGuestDriven(threadId: string): boolean;
  threadPersonKey(threadId: string): string | undefined;
}

/** The id of the external runtime's run, for its requester. */
function externalRunId(grant: InternalCapability["externalRuntime"]): string {
  // Upstream's run id: the runtime (bot) and its thread, so two runtimes
  // never share a run even on one thread id.
  if (grant && typeof grant === "object" && "threadId" in grant) return externalRuntimeRunId(grant.botId, grant.threadId);
  return "external";
}

/** Who hands work on from this turn, for the root the first hand-off of the
 * turn opens (docs/runtime-contract.md §9): a standing external runtime
 * (its results wait in its inbox, `reply: poll`), a routine run (a webhook's
 * is outside lineage), a Cloud guest's conversation. Undefined for a
 * person's chat, whose origin the request's own record settles (turnOrigin).
 * Lost in the #1388 split with the test capability's beginTurn (#2204). */
export function openerForHandoff(
  capability: Pick<InternalCapability, "botId" | "threadId" | "externalRuntime">,
  threadId: string,
  { activeRoutineRunForThread, cloudGuestDriven, threadPersonKey }: HandoffOpenerDeps,
): HandoffOpener | undefined {
  if (capability.externalRuntime) {
    return {
      requester: { kind: "external_runtime", runId: externalRunId(capability.externalRuntime), botId: capability.botId, threadId },
      origin: { kind: "outside", source: "external_runtime", ref: threadId },
    };
  }
  const run = activeRoutineRunForThread(threadId);
  if (run) {
    return {
      requester: { kind: "routine_run", runId: run.id, botId: run.botId, threadId },
      origin: run.triggerSource === "webhook"
        ? { kind: "outside", source: "webhook", ref: run.routineId }
        : { kind: "routine", source: "routine", ref: run.routineId },
    };
  }
  if (cloudGuestDriven(threadId)) {
    const guest = threadPersonKey(threadId);
    return {
      requester: { kind: "person", botId: capability.botId, threadId },
      origin: { kind: "outside", source: "guest", ref: threadId, ...(guest ? { onBehalfOf: guest } : {}) },
    };
  }
  return undefined;
}

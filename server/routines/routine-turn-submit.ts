import type { TurnStart } from "../../shared/custom-rules.ts";
import type { TurnSpeaker } from "../engines/engine-access.ts";
import type { ProposeRoutineRequestArgs, RoutineRequestService } from "./routine-requests.ts";

interface RoutineTurnSubmitDeps {
  privateThreads(): boolean;
  groupByThread(threadId: string): unknown;
  turnStartFor(threadId: string): TurnStart;
  speaker(threadId: string): TurnSpeaker | undefined;
}

export function createRoutineTurnSubmit(service: Pick<RoutineRequestService, "submit">, deps: RoutineTurnSubmitDeps) {
  return (input: Record<string, unknown>) => {
    const { threadId } = input;
    let actorPrincipalId: string | undefined;
    if (deps.privateThreads() && typeof threadId === "string" && !deps.groupByThread(threadId) && deps.turnStartFor(threadId) === "person") {
      // The recorded speaker carries the person's identity. Effective speakers
      // used for engine access can fall back to a bot's owner.
      const speaker = deps.speaker(threadId);
      if (speaker?.origin === "person") actorPrincipalId = speaker.principalId?.trim().toLowerCase() || undefined;
    }
    return service.submit({ ...(input as unknown as ProposeRoutineRequestArgs), actorPrincipalId });
  };
}

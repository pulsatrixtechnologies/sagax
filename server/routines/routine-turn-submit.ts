import type { TurnStart } from "../../shared/custom-rules.ts";
import type { TurnSpeaker } from "../engines/engine-access.ts";
import { ownSessionTurns } from "./routine-origin.ts";
import type { ProposeRoutineRequestArgs, RoutineRequestService } from "./routine-requests.ts";

interface RoutineTurnSubmitDeps {
  privateThreads(): boolean;
  groupByThread(threadId: string): unknown;
  turnStartFor(threadId: string): TurnStart;
  speaker(threadId: string): TurnSpeaker | undefined;
  /** The person whose own sign-in started the turn under way. Absent: the server's record (server/routines/routine-origin.ts). */
  ownSessionTurn?(threadId: string): string | undefined;
}

export function createRoutineTurnSubmit(service: Pick<RoutineRequestService, "submit">, deps: RoutineTurnSubmitDeps) {
  return (input: Record<string, unknown>) => {
    const { threadId } = input;
    let actorPrincipalId: string | undefined;
    let ownSessionTurn = false;
    if (deps.privateThreads() && typeof threadId === "string" && !deps.groupByThread(threadId) && deps.turnStartFor(threadId) === "person") {
      // The recorded speaker carries the person's identity. Effective speakers
      // used for engine access can fall back to a bot's owner.
      const speaker = deps.speaker(threadId);
      // Their own turn only when their own sign-in started it and nothing else joined it:
      // a turn an AI client or the console opened in their name is not theirs here.
      if (speaker?.origin === "person") actorPrincipalId = speaker.principalId?.trim().toLowerCase() || undefined;
      // Their own turn only when their own sign-in started it and nothing else joined it:
      // a turn an AI client or the console opened in their name is not theirs here.
      ownSessionTurn = Boolean(actorPrincipalId) && (deps.ownSessionTurn ?? ((id: string) => ownSessionTurns.of(id)))(threadId) === actorPrincipalId;
    }
    return service.submit({ ...(input as unknown as ProposeRoutineRequestArgs), actorPrincipalId, ownSessionTurn });
  };
}

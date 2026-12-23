// The bot's routine tool (server/routes/internal-requests-handlers.ts): each
// request, and each card a kept rule answers in its place, carries the person
// the turn works for (server/people/turn-person.ts), in a group, on another
// bot's hop and in a routine's own run as in a conversation. Read on the
// server, never from the request. What it is worth: routine-asker.ts.
import type { OwnedBot, TurnPersonReader } from "../people/turn-person.ts";
import type { ProposeRoutineRequestArgs, RoutineRequestService } from "./routine-requests.ts";

interface RoutineTurnDeps {
  /** a server several people share (Perspicax); elsewhere nobody is named */
  organization(): boolean;
  turnPerson: Pick<TurnPersonReader, "of">;
  bot(id: string): OwnedBot | null | undefined;
}

type ResolveArgs = Parameters<RoutineRequestService["resolve"]>[0];

const personOf = (deps: RoutineTurnDeps, turn: { threadId: string; botId: string }): string | undefined =>
  deps.organization() ? deps.turnPerson.of(turn.threadId, deps.bot(turn.botId)) || undefined : undefined;

export function createRoutineTurnSubmit(service: Pick<RoutineRequestService, "submit">, deps: RoutineTurnDeps) {
  return (input: Record<string, unknown>) => {
    const args = input as unknown as ProposeRoutineRequestArgs;
    return service.submit({ ...args, actorPrincipalId: personOf(deps, args) });
  };
}

export function createRoutineTurnRule(service: Pick<RoutineRequestService, "resolve">, deps: RoutineTurnDeps) {
  return (args: ResolveArgs): ReturnType<RoutineRequestService["resolve"]> => {
    if (!deps.organization()) return service.resolve(args);
    const actorPrincipalId = personOf(deps, args);
    // nobody known: the card stays open, for a person to answer
    if (!actorPrincipalId) return { claimed: false, state: "not_found" };
    // the rule answers, not the person's hand: it names no creator (routine-origin.ts)
    return service.resolve({ ...args, actorPrincipalId, through: "bot" });
  };
}

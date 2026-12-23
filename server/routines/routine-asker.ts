// A routine never does more for a person than they may do themselves. Its
// runs act with one person's identity (`runAs`, else the bot's owner), so
// whoever has a bot write, start or delete a routine is named with it:
//
//   - what they write runs as them (RoutineManager: "whoever rewrites the work
//     is the person it runs as"), never as the bot's owner by default;
//   - someone else's routine is changed, paused, resumed or deleted by a
//     person the routine pages let do it (`run` on the bot), its own person or
//     an admin; started now by the bot's owner, its own person or an admin;
//   - a turn nobody known asked for applies nothing on its own: its card waits
//     for a person, and it is theirs once they answer it.
//
// Who that person is for a bot's turn: server/people/turn-person.ts, handed
// over by routine-turn-submit.ts.
// Both verdicts are the rules the app's routes ask (principalMayRunRoutine,
// speakerMayRunRoutineNow): none is written here. A server with no accounts
// has one person, and nothing here applies.
// routine-asker.guard.test.ts fails on a new path that writes or starts a
// routine without its person.
import type { RoutineRequestOperation } from "../../shared/routine-request.ts";

type RoutineAction = RoutineRequestOperation["action"];
type RoutineOf = { botId: string; runAs?: string; target?: string; groupId?: string };

export interface RoutineAskerDeps {
  /** a server several people share (Perspicax) */
  organization(): boolean;
  /** `run` on the routine's bot: what the routine pages ask before a change. */
  mayRunRoutinesOf(principalId: string, routine: RoutineOf): boolean;
  /** The Run now rule: the bot's owner, the person it runs as, or an admin. */
  mayRunNow(principalId: string | undefined, routine: RoutineOf): boolean;
}

export interface RoutineAskerRule {
  organization(): boolean;
  /** Why this person can't have that done to that routine, or null. */
  refusal(principalId: string, action: Exclude<RoutineAction, "create">, routine: RoutineOf): string | null;
}

export const ROUTINE_RUN_NOT_YOURS = "Only the bot's owner, the person this routine runs as or an admin can run it now.";
export const ROUTINE_NOT_YOURS = "This routine is someone else's: only its bot's owner, the person it runs as, someone allowed to run this bot's routines or an admin can change it. You can ask for a routine of your own instead; it runs as you.";
/** A turn nobody known asked for, where a person is needed at once. */
export const ROUTINE_NOBODY = "Sagax can't tell which person this routine is for. Ask for it in your own conversation with this bot.";

export function createRoutineAsker(deps: RoutineAskerDeps): RoutineAskerRule {
  return {
    organization: deps.organization,
    refusal(principalId, action, routine) {
      if (!deps.organization()) return null;
      if (deps.mayRunNow(principalId, routine)) return null;
      if (action === "run_now") return ROUTINE_RUN_NOT_YOURS;
      return deps.mayRunRoutinesOf(principalId, routine) ? null : ROUTINE_NOT_YOURS;
    },
  };
}

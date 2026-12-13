// #3503: what one bot says to another bot of the same person stays between
// the two bots.
//
// "Nothing invisible" (#2901, #2915) and the relay of a result that needs the
// person (2026-11-05) copied every turn of a thread another bot opened into
// the person's own conversation. That exchange is not addressed to the
// person: it stays in the two bots' thread (the orchestrator's work view and
// the team bot's own chat show it).
//
// What still reaches the person from such a thread: an approval card, an
// item the bot marks for them with an explicit tag
// (shared/person-attention.ts), a failure of the work, and (D-20261210-019)
// a question the work parks on: the hand-over's own question card where the
// work was asked for (server/index-leaves/postInputRequest.ts), as when the
// bots belong to two people, answered in place into the waiting work. The
// attention relay adds no second card for that question in the team bot's
// conversation (person-attention-relay.ts). An AI client's conversation, a
// routine's, a thread the bot opened for itself and a thread a bot of
// another person opened keep today's rules.

import type { WireTask } from "../../shared/wire.ts";

/** Whether two bots belong to the same person. */
export type SameOwner = (botId: string, otherBotId: string) => boolean;

type OpenedTask = Pick<WireTask, "openedBy" | "routineRunId" | "routineResults">;

/** A thread another bot of the same person opened for `botId` (a hand-over,
 * a pair conversation, a thread a bot opened). Never an AI client's
 * conversation, a routine run's task, a thread the bot opened for itself,
 * or one a bot of another person opened. */
export function openedByOwnBot(task: OpenedTask | undefined, botId: string, sameOwner: SameOwner | undefined): boolean {
  const opener = task?.openedBy;
  if (!task || !opener || !sameOwner) return false;
  if (opener.kind === "agent" || !opener.botId || opener.botId.startsWith("agent:") || opener.botId === botId) return false;
  if (task.routineRunId || task.routineResults === true) return false;
  return sameOwner(botId, opener.botId);
}

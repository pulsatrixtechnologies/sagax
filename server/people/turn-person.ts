// Whose work a bot's turn is: the one reading of it for the rules that bound
// what a bot does by what that person may do themselves (the working-folder
// rule, server/people/working-folder.ts; the routine rule,
// server/routines/routine-asker.ts).
import { speakerPrincipal, type TurnSpeaker } from "../engines/engine-access.ts";
import { threadOwner } from "../threads/thread-privacy.ts";

export type OwnedBot = { id: string; ownerUserId?: unknown };

export interface TurnPersonDeps {
  effectiveBotOwner(bot: { ownerUserId?: unknown }): string;
  bot(id: string): OwnedBot | null | undefined;
  botByThread(threadId: string): OwnedBot | null | undefined;
  taskByThread(botId: string, threadId: string): { ownerPrincipalId?: string } | null | undefined;
  turnSpeaker(threadId: string): TurnSpeaker | undefined;
}

export interface TurnPersonReader {
  /** Whose one-to-one conversation this is; undefined in a group. */
  conversation(threadId: string): string | undefined;
  /** The person the turn of `acting` in this conversation works for: who
   * spoke, else whose conversation it is. "" when nobody is known: a recorded
   * speaker nobody knows never counts as the conversation's person nor as the
   * bot's owner (the rule of speakerPrincipal). In a group, a bot's own
   * routine works for its owner; a turn there with no person at all is
   * recorded as the operator's, and that is nobody. */
  of(threadId: string, acting: OwnedBot | null | undefined): string;
}

export function createTurnPerson(deps: TurnPersonDeps): TurnPersonReader {
  const conversation = (threadId: string): string | undefined => {
    const direct = deps.botByThread(threadId);
    return direct ? threadOwner(deps.taskByThread(direct.id, threadId), deps.effectiveBotOwner(direct)) : undefined;
  };
  return {
    conversation,
    of(threadId, acting) {
      const speaker = deps.turnSpeaker(threadId);
      const direct = deps.botByThread(threadId);
      if (!speaker) return conversation(threadId) ?? "";
      const from = speaker.origin === "peer" && speaker.fromBotId ? deps.bot(speaker.fromBotId) : undefined;
      // work with no person named, in someone's own conversation, is theirs
      const unnamed = speaker.origin === "owner-routine" ? conversation(threadId) ?? (acting ? deps.effectiveBotOwner(acting) : "")
        : direct ? deps.effectiveBotOwner(direct) : "";
      return speakerPrincipal(speaker, unnamed, from ? deps.effectiveBotOwner(from) : undefined).trim().toLowerCase();
    },
  };
}

export interface TurnPersonFactsDeps {
  /** a server several people share (Perspicax) */
  organization(): boolean;
  bot(id: string): OwnedBot | null | undefined;
  effectiveBotOwner(bot: { ownerUserId?: unknown }): string;
  isOrgAdmin(principalId: string): boolean;
  /** Who speaks on a server of one person. */
  soloPerson(threadId: string): string | undefined;
}

export function createTurnPersonFacts(reader: TurnPersonReader, deps: TurnPersonFactsDeps) {
  /** The person the bot's turn there works for; undefined for nobody known. */
  const turnPersonAt = (threadId: string, botId: string): string | undefined =>
    deps.organization() ? reader.of(threadId, deps.bot(botId)) || undefined : deps.soloPerson(threadId);
  /** Whether that turn works for someone other than the bot's owner or an
   * admin, or for nobody known (server/heartbeat/heartbeat.ts). */
  const turnWorksForOther = (botId: string, threadId: string): boolean => {
    const bot = deps.bot(botId);
    if (!deps.organization() || !bot) return false;
    const person = turnPersonAt(threadId, botId);
    return !person || (person !== deps.effectiveBotOwner(bot).trim().toLowerCase() && !deps.isOrgAdmin(person));
  };
  return { turnPersonAt, turnWorksForOther };
}

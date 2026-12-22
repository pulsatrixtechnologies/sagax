/** The message that closes a bot run (#9862): the last message of its
 * provider turn. Only a settled turn is stamped: one whose closing message
 * is terminal, or whose turn is no longer among the running ones, so a turn
 * still writing never wears an end time. Structural: keeps this a types-only
 * module the store and the server tests can both use. */
export interface TurnEndMessage {
  id: string;
  role: "bot" | "user";
  turnId?: string;
  turnTerminal?: boolean;
}

/** The ids of the messages that end a settled turn in this transcript: a bot
 * message whose turn no other message in the branch continues and the turn is
 * over. An edited fork of the closing message ends it too, so ids, not
 * positions. */
export function turnEndIds(messages: readonly TurnEndMessage[], liveTurns: ReadonlySet<string> = new Set()): ReadonlySet<string> {
  const turns = new Map<string, TurnEndMessage>();
  for (const message of messages) {
    if (message.role !== "bot" || !message.turnId) continue;
    // the later one wins: the array is the branch in order, so this keeps
    // the last message of the turn, which is where the run ended
    turns.set(message.turnId, message);
  }
  const ends = new Set<string>();
  for (const [turnId, last] of turns) {
    if (last.turnTerminal || !liveTurns.has(turnId)) ends.add(last.id);
  }
  return ends;
}
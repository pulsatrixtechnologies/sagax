/** The message that closes a bot run (#9862): the last message of its
 * provider turn. The time shown under it is the moment the run finished, in
 * the person's local time, so a transcript of several runs reads as one time
 * per run instead of a time per message. Structural: keeps this a types-only
 * module the store and the server tests can both use. */
export interface TurnEndMessage {
  id: string;
  role: "bot" | "user";
  turnId?: string;
}

const caches = new WeakMap<readonly TurnEndMessage[], ReadonlySet<string>>();

/** The ids of the messages that end a turn in this transcript: a bot
 * message whose turn no other message in the branch continues. An edited
 * fork of the closing message ends it too, so ids, not positions. */
export function turnEndIds(messages: readonly TurnEndMessage[]): ReadonlySet<string> {
  const cached = caches.get(messages);
  if (cached) return cached;
  const turns = new Map<string, string>();
  for (const message of messages) {
    if (message.role !== "bot" || !message.turnId) continue;
    // the later one wins: the array is the branch in order, so this keeps
    // the last message of the turn, which is where the run ended
    turns.set(message.turnId, message.id);
  }
  const ends = new Set<string>();
  for (const id of turns.values()) ends.add(id);
  caches.set(messages, ends);
  return ends;
}
/** Turns each bot took in one room round, keyed by that round's `spoken` set, so a repeat @mention is answered once per reply. */
const roundTurns = new WeakMap<Set<string>, Map<string, number>>();

export function noteGroupTurn(spoken: Set<string>, botId: string): void {
  spoken.add(botId);
  const turns = roundTurns.get(spoken) ?? new Map<string, number>();
  turns.set(botId, (turns.get(botId) ?? 0) + 1);
  roundTurns.set(spoken, turns);
}

/** Snapshot now; the returned function counts the turns a bot has taken in this round since. */
export function turnsSince(spoken: Set<string>): (botId: string) => number {
  const before = new Map(roundTurns.get(spoken));
  return (botId) => (roundTurns.get(spoken)?.get(botId) ?? 0) - (before.get(botId) ?? 0);
}

// Each message gets one spoken set, passed unchanged to every mention branch.
// A negative balance records that the room has already explained the stop.
const repliesLeft = new WeakMap<Set<string>, number>();

export function takeRoomReply(spoken: Set<string>, limit: number): "allow" | "report" | "stop" {
  const left = repliesLeft.get(spoken) ?? limit;
  if (left < 0) return "stop";
  repliesLeft.set(spoken, left - 1);
  return left === 0 ? "report" : "allow";
}

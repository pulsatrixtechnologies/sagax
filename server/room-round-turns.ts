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

// Sibling branches share the same set. Snapshot the setting at the first turn.
type RoomReplyBudget = {
  limit: number;
  beforeTurn(wait?: () => Promise<"run" | "skip" | "stop">): Promise<"allow" | "skip" | "cancel" | "report" | "stop">;
};
const budgets = new WeakMap<Set<string>, RoomReplyBudget>();

export function roomReplyBudget(spoken: Set<string>, limit: number): RoomReplyBudget {
  const existing = budgets.get(spoken);
  if (existing) return existing;
  let remaining = limit;
  let reported = false;
  function exhausted() {
    if (reported) return "stop";
    reported = true;
    return "report";
  }
  const budget: RoomReplyBudget = {
    limit,
    async beforeTurn(wait) {
      if (!remaining) return exhausted();
      if (wait) {
        const verdict = await wait();
        if (verdict === "stop") return "cancel";
        if (verdict === "skip") return "skip";
        if (!remaining) return exhausted();
      }
      remaining--;
      return "allow";
    },
  };
  budgets.set(spoken, budget);
  return budget;
}

import type { LidReturnInput, LidRule, LidWrite } from "./lid-return-types.ts";

type Held = LidRule & { path: string };
type Candidate = { write: LidWrite; before?: Held };
type Verdict = "allow" | "deny" | "timeout";
type Group = { rule: LidRule; writes: LidWrite[] };

function key(rule: LidRule): string {
  return JSON.stringify([rule.id, rule.org, rule.own, rule.words]);
}

function declined(before: Held | undefined, rule: LidRule, path: string): boolean {
  return before?.behavior === "ask" && before.path === path && before.id === rule.id;
}

/** A delivery starts all bundles synchronously. Collect their lists before
 * opening cards on the next microtask, without waiting on other rules. */
export type ReturnCards = Map<string, { writes: LidWrite[]; answer: Promise<Verdict> }>;


export async function reviewGroups(input: LidReturnInput, candidates: Candidate[], declinedGroup: (writes: LidWrite[], rule: LidRule) => void, cards: ReturnCards, sleep: string) {
  const groups = new Map<string, Group>();
  const decisions = new Map<LidWrite, { rule: LidRule; answer: Verdict }>();
  const ask = async (rule: LidRule, writes: LidWrite[]): Promise<Verdict> => {
    if (!input.host?.ask || input.access() === "never") return "timeout";
    return input.host.ask({ ...writes[0]!, botIds: [...new Set(writes.map(w => w.botId))], paths: writes.map(w => w.path), computer: input.computer, rule });
  };
  for (const { write, before } of candidates) {
    const rule = input.host?.rule?.(write);
    if (rule?.behavior !== "ask" || declined(before, rule, write.path)) continue;
    const group = groups.get(key(rule)) ?? { rule, writes: [] };
    group.writes.push(write);
    groups.set(key(rule), group);
  }
  await Promise.all([...groups.values()].map(async ({ rule, writes }) => {
    const id = JSON.stringify([sleep, writes[0]!.threadId, key(rule)]);
    let card = cards.get(id);
    if (!card) {
      const list: LidWrite[] = [];
      const answer = Promise.resolve().then(() => ask(rule, list)).catch(() => "timeout" as const);
      card = { writes: list, answer };
      cards.set(id, card);
    }
    card.writes.push(...writes);
    const answer = await card.answer;
    if (answer === "deny") declinedGroup(writes, rule);
    for (const write of writes) decisions.set(write, { rule, answer });
  }));

  return async ({ write, before }: Candidate, path: string): Promise<Held | "timeout" | null> => {
    // A collision changes the destination, not the approved write.
    // Read the rule again below before accepting the alternate name.
    const initial = decisions.get(write);
    if (initial?.answer === "timeout") return "timeout";
    if (initial?.answer === "deny") return { ...initial.rule, path };
    const current = { ...write, path };
    const rule = input.host?.rule?.(current);
    if (!rule) return null;
    if (rule.behavior === "deny" || declined(before, rule, path)) return { ...rule, path };
    if (initial && key(initial.rule) === key(rule)) return null;
    const answer = await ask(rule, [current]);
    if (answer === "deny") return { ...rule, path };
    const latest = input.host?.rule?.(current);
    if (latest?.behavior === "deny") return { ...latest, path };
    return answer === "allow" && (!latest || key(latest) === key(rule)) ? null : "timeout";
  };
}

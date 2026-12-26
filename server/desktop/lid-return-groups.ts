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

/** Freeze membership before opening a card. A bundle belongs to just one
 * conversation and sleep. A sibling name or a changed rule needs a new yes. */
export async function reviewGroups(input: LidReturnInput, candidates: Candidate[], declinedGroup: (writes: LidWrite[], rule: LidRule) => void) {
  const groups = new Map<string, Group>();
  const decisions = new Map<LidWrite, { rule: LidRule; answer: Verdict }>();
  const ask = async (rule: LidRule, writes: LidWrite[]): Promise<Verdict> => {
    if (!input.host?.ask || input.access() === "never") return "timeout";
    return input.host.ask({ ...writes[0]!, paths: writes.map(w => w.path), computer: input.computer, rule });
  };
  for (const { write, before } of candidates) {
    const rule = input.host?.rule?.(write);
    if (rule?.behavior !== "ask" || declined(before, rule, write.path)) continue;
    const group = groups.get(key(rule)) ?? { rule, writes: [] };
    group.writes.push(write);
    groups.set(key(rule), group);
  }
  await Promise.all([...groups.values()].map(async ({ rule, writes }) => {
    const answer = await ask(rule, writes).catch(() => "timeout" as const);
    if (answer === "deny") declinedGroup(writes, rule);
    for (const write of writes) decisions.set(write, { rule, answer });
  }));

  return async ({ write, before }: Candidate, path: string): Promise<Held | "timeout" | null> => {
    const initial = path === write.path ? decisions.get(write) : undefined;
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

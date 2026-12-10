/** A refusal Sagax made itself (an approval rule, a safety stop, a grant).
 * Drivers publish every answer as the person's. The bus reads this mark
 * once and publishes the resolution as `auto`, so the booking watch can
 * say a rule refused it. A person's decline never carries the mark. */

export const RULE_DENIAL_SOURCE = "auto" as const;

export function ruleDenial(message?: string): { behavior: "deny"; message?: string; source: typeof RULE_DENIAL_SOURCE } {
  return message === undefined
    ? { behavior: "deny", source: RULE_DENIAL_SOURCE }
    : { behavior: "deny", message, source: RULE_DENIAL_SOURCE };
}

export function isRuleDenial(decision: { behavior?: string; source?: string } | null | undefined): boolean {
  return decision?.behavior === "deny" && decision.source === RULE_DENIAL_SOURCE;
}

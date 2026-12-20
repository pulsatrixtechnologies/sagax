// An engine account refusing work in its own words: its usage limit, or its
// credit. One copy for the server (server/drivers/retry.ts,
// server/routines/routine-recovery.ts) and the chat, which writes no card
// for either (the maintainer, 2026-11-04; #3552: the conversation's one limit line says it).

/** A usage limit (a plan window, a weekly or 5-hour limit). */
export const USAGE_LIMIT = /\busage limits?\b|\b(?:exhausted|exceeded) (?:your|its) (?:daily|weekly|monthly|session|5-hour|plan|subscription) (?:quota|limit)\b|\breached (?:your|its) (?:(?:weekly|daily|monthly|session|5-hour|plan|subscription) )?limits?\b|\bhit your (?:(?!rate\b)[\w'’-]+ ){0,3}(?:limit|budget)\b|\b(?:weekly|daily|monthly|subscription|usage|session|5-hour) limit reached\b|\bout of (?:usage(?: credits)?|extra usage|credits)\b/i;

/** A provider refusing for want of credit or payment. */
export const OUT_OF_CREDITS = /\bpayment required\b|\b(?:http|status) 402\b|\binsufficient (?:account )?(?:funds|balance|credits?)\b|\b(?:credit|account) balance is too low\b|\busage balance (?:is |has been )?(?:used up|exhausted)\b|\bout of credits?\b|\bno credits? (?:left|remaining)\b|\bused all (?:available |of (?:your|its) )?credits\b/i;

/** Claude: this model runs on extra usage and those credits are used up
 * (plan windows still work). Same surface as a usage limit: no red card in
 * the chat; limit-failover moves the turn to a model the plan includes
 * (D-20261130-040). */
export const EXTRA_USAGE_CREDITS =
  /runs on extra usage for your account, and those credits are used up/i;

/** Whether a failed turn's cause is the engine account's limit or credit. */
export function isEngineLimitWords(cause: string): boolean {
  return USAGE_LIMIT.test(cause) || OUT_OF_CREDITS.test(cause) || EXTRA_USAGE_CREDITS.test(cause);
}

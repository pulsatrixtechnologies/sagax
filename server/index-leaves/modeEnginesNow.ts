/** One read of what this person can be served by now, for everything a mode
 * (Heavy, Fast, ...) may run: Auto's pick (`autoPickForTurn`) and a Heavy run
 * that replaces a fallen expert (`runHeavyTeam`) both call it, so the two
 * filters cannot drift (M-20261129-006, M-20261126-101, D-20261126-018).
 *
 * - `offered`: `autoEnginesFor` (enabled, allowed, a usable account, answering).
 * - `refused`: what a refusal holds for this payer (`autoRefusalsFor`).
 * - `open`: offered minus an account at its usage limit (M-20261126-101).
 * - `engines`: `open`, or `offered` when every engine is at its limit (the
 *   pick keeps its list and the limit says when); `allLimited` says so.
 * - `modeEngines` / `modeOpen`: `engines` / `open` minus a provider the
 *   organization hid; the hidden base stays Auto's own engine, never a mode's
 *   new choice (D-20261126-018, #5417 / #5351). */
export type Host = Record<string, any>;

export function modeEnginesNow(host: Host, bot: Host, speaker: unknown, guestConfined = false, cachedOnly = false): {
  payer: string; refused: Array<{ instanceId: string; model: string }>; offered: Host[]; open: Host[]; engines: Host[]; allLimited: boolean; modeEngines: Host[]; modeOpen: Host[];
} {
  const payer = host.autoPayerKey(bot, speaker);
  const refused = host.autoRefusalsFor?.(payer) ?? [];
  const offered: Host[] = host.autoEnginesFor?.(bot, speaker, guestConfined, undefined, false, cachedOnly) ?? [];
  const limited: Set<string> = host.limitFailover?.autoExcluded?.(payer, offered, "report") ?? new Set<string>();
  const open = offered.filter((engine) => !limited.has(engine.instanceId));
  const engines = open.length ? open : offered;
  const allLimited = offered.length > 0 && open.length === 0;
  const shown = (engine: Host) => !host.orgEngineHidden?.(engine.instanceId);
  return { payer, refused, offered, open, engines, allLimited, modeEngines: engines.filter(shown), modeOpen: open.filter(shown) };
}

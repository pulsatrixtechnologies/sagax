// How many bots this server accepts. A person who runs their own server sets
// it with SAGAX_MAX_BOTS; a missing or invalid value keeps the default.

export const DEFAULT_WORKSPACE_BOTS = 100;

export function workspaceBotLimit(raw: string | undefined): number {
  const text = raw?.trim() ?? "";
  const limit = /^\d+$/.test(text) ? Number(text) : 0;
  return Number.isSafeInteger(limit) && limit > 0 ? limit : DEFAULT_WORKSPACE_BOTS;
}

export const MAX_WORKSPACE_BOTS = workspaceBotLimit(process.env.SAGAX_MAX_BOTS);

/** How many bot ids one section or peer list takes. The limit says how many
 * bots are created; it never narrows how the bots already there are grouped
 * or reach each other, even when it is set below their number. */
export function botListBound(botCount: number, limit: number = MAX_WORKSPACE_BOTS): number {
  return Math.max(DEFAULT_WORKSPACE_BOTS, limit, botCount);
}

/** Why `adding` new bots cannot join the `existing` ones, or null when they fit. */
export function botLimitRefusal(existing: number, adding: number): string | null {
  return existing + adding > MAX_WORKSPACE_BOTS ? `this workspace is limited to ${MAX_WORKSPACE_BOTS} bots` : null;
}

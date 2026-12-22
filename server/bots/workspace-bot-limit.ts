// How many bots this server accepts. A person who runs their own server sets
// it with SAGAX_MAX_BOTS; a missing or invalid value keeps the default.

export const DEFAULT_WORKSPACE_BOTS = 100;

export function workspaceBotLimit(raw: string | undefined): number {
  const text = raw?.trim() ?? "";
  const limit = /^\d+$/.test(text) ? Number(text) : 0;
  return Number.isSafeInteger(limit) && limit > 0 ? limit : DEFAULT_WORKSPACE_BOTS;
}

export const MAX_WORKSPACE_BOTS = workspaceBotLimit(process.env.SAGAX_MAX_BOTS);

// The one limit check every path that adds an MCP server goes through: a person's add, import, package import,
// marketplace, a bot's own add, and the server list a bot chooses on create and patch. A bot reaches at most
// MAX_BOT_MCP_SERVERS servers of its own plus the shared ones, and the install holds at most MAX_MCP_SERVERS. The
// numbers are the ones main has; the check only refuses what main refused, on the bot's chosen list as well.
import type { McpServerSpec, StdioMcpSpec } from "../contracts.ts";

export const MAX_MCP_SERVERS = 100;
/** A bot may reach at most this many: shared servers count, so a bot never reaches more than its own list plus the
 * largest own count in the install. */
export const MAX_BOT_MCP_SERVERS = 20;

/** How many servers no bot owns, and how many are `botId`'s own: what a bot's turns reach, counted the way they
 * mount them. */
export function mcpServerCountsFor(current: Record<string, unknown>, botId: string | undefined): { shared: number; own: number } {
  let shared = 0;
  let own = 0;
  for (const value of Object.values(current)) {
    const bot = value && typeof value === "object" && !Array.isArray(value) ? (value as { bot?: unknown }).bot : undefined;
    if (typeof bot === "string") { if (bot === botId) own++; } else shared++;
  }
  return { shared, own };
}

export type McpServersRefusal = { status: number; error: string } | null;

/** The install's cap, then the bot's room when `botId` is given. `total` is every stored server, `reaches` what the
 * bot's turns would reach once the additions are in: its own plus the shared ones. */
function capRefusal(total: number, reaches: number, botId: string | undefined): McpServersRefusal {
  if (total > MAX_MCP_SERVERS) {
    return { status: 400, error: `You can add at most ${MAX_MCP_SERVERS} MCP servers.` };
  }
  if (botId !== undefined && reaches > MAX_BOT_MCP_SERVERS) {
    return {
      status: 400,
      error: `That bot already reaches at most ${MAX_BOT_MCP_SERVERS} MCP servers. Turn one off for it, or remove one it owns.`,
    };
  }
  return null;
}

/** Refuses `adding` more servers next to `current`, or null when they all fit. `botId`: the servers are added for that
 * bot (its own add), so its own servers plus the shared ones may not go past MAX_BOT_MCP_SERVERS. */
export function mcpServersRefusal(
  current: Record<string, unknown>,
  adding: ReadonlyArray<{ server: object }>,
  botId?: string,
): McpServersRefusal {
  const now = mcpServerCountsFor(current, botId);
  let shared = 0;
  let own = 0;
  for (const entry of adding) {
    if (typeof (entry.server as { bot?: unknown }).bot === "string") own++;
    else shared++;
  }
  return capRefusal(Object.keys(current).length + adding.length, now.shared + shared + now.own + own, botId);
}

/** Refuses a bot's chosen server list on create and patch: the shared servers plus the largest own count may not go
 * past MAX_BOT_MCP_SERVERS for the bot, and the install's cap holds. */
export function botMcpSelectionRefusal(
  current: Record<string, unknown>,
  chosen: readonly string[],
  all: ReadonlyMap<string, { bot?: unknown; enabled?: boolean }>,
  botId: string,
): McpServersRefusal {
  const now = mcpServerCountsFor(current, botId);
  let selectedShared = 0;
  let selectedOwn = 0;
  for (const name of chosen) {
    const server = all.get(name);
    if (!server) continue;
    if (typeof server.bot === "string") { if (server.bot === botId) selectedOwn++; } else selectedShared++;
  }
  return capRefusal(now.shared + now.own, selectedShared + selectedOwn, botId);
}

/** The enabled command servers, each with the bot it is for, out of a config's `mcpServers` block. */
export function commandServersFor(
  raw: Record<string, unknown> | undefined,
  parse: (name: string, value: unknown) => { ok: true; server: McpServerSpec & { enabled?: boolean } } | { ok: false; error: string },
): Record<string, StdioMcpSpec & { bot?: string }> {
  const out: Record<string, StdioMcpSpec & { bot?: string }> = {};
  for (const [name, value] of Object.entries(raw ?? {})) {
    const parsed = parse(name, value);
    if (!parsed.ok || !("command" in parsed.server) || parsed.server.enabled === false) continue;
    const { command, args, env, ...rest } = parsed.server as StdioMcpSpec & { bot?: string };
    out[name] = { command, args, env, ...(rest.bot ? { bot: rest.bot } : {}) };
  }
  return out;
}

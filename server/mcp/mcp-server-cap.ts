// The one limit check on MCP servers. A bot's turns reach the shared servers (no bot owns them) plus its own, so
// mcpServersRefusal, which every path that adds a server to the install calls (a person's add and import in
// server/routes/mcp-servers-http.ts, package import, marketplace, the plugin add in server/index.ts, and a bot's own
// add in server/mcp/mcp-bot-servers.ts), and a person's edit that moves a server to another bot (mcpServerEditRefusal),
// refuses an add after which the shared servers plus the largest count any one
// bot owns go past MAX_BOT_MCP_SERVERS, or the install holds more than MAX_MCP_SERVERS. A bot's chosen list on create
// and patch only narrows what it reaches, and goes through botMcpSelectionRefusal: at most MAX_BOT_MCP_SERVERS names.
// The numbers: main held at most 20 servers in all and let a chosen list name at most 20; 20 stays every bot's limit
// and every chosen list's, and only the install's own total is now 100, so the bots' own servers do not crowd each
// other out. Neither number is raised anywhere else.
import type { McpServerSpec, StdioMcpSpec } from "../contracts.ts";

export const MAX_MCP_SERVERS = 100;
/** The most servers any one bot reaches (the shared ones plus its own), and the most names a chosen list holds. */
export const MAX_BOT_MCP_SERVERS = 20;

export type McpServersRefusal = { status: number; error: string } | null;

/** The bot a stored or new server is for, or undefined for a shared one (every bot reaches it). */
function ownerOf(value: unknown): string | undefined {
  const bot = value && typeof value === "object" && !Array.isArray(value) ? (value as { bot?: unknown }).bot : undefined;
  return typeof bot === "string" && bot ? bot : undefined;
}

/** Every stored server by name, with the bot it is for (undefined: shared). */
export function mcpServerOwners(current: Record<string, unknown>): Map<string, string | undefined> {
  return new Map(Object.entries(current).map(([name, value]) => [name, ownerOf(value)]));
}

/** What the install holds: every server, the shared ones, and each bot's own count. */
export function mcpServerCounts(current: Record<string, unknown>): { total: number; shared: number; own: Map<string, number> } {
  let shared = 0;
  const own = new Map<string, number>();
  for (const bot of mcpServerOwners(current).values()) {
    if (bot === undefined) shared++;
    else own.set(bot, (own.get(bot) ?? 0) + 1);
  }
  return { total: Object.keys(current).length, shared, own };
}

/** The most servers any one bot's turns reach: the shared ones plus the largest own count. */
export function largestMcpReach(counts: { shared: number; own: ReadonlyMap<string, number> }): number {
  return counts.shared + Math.max(0, ...counts.own.values());
}

/** Refuses `adding` new servers next to `current`, or null when they all fit. Each new server counts as the bot's own
 * when it carries `bot`, shared otherwise. */
export function mcpServersRefusal(current: Record<string, unknown>, adding: ReadonlyArray<{ server: object }>): McpServersRefusal {
  const counts = mcpServerCounts(current);
  for (const { server } of adding) {
    counts.total++;
    const bot = ownerOf(server);
    if (bot === undefined) counts.shared++;
    else counts.own.set(bot, (counts.own.get(bot) ?? 0) + 1);
  }
  if (counts.total > MAX_MCP_SERVERS) {
    return { status: 400, error: `You can add at most ${MAX_MCP_SERVERS} MCP servers.` };
  }
  if (largestMcpReach(counts) > MAX_BOT_MCP_SERVERS) {
    return {
      status: 400,
      error: `A bot can reach at most ${MAX_BOT_MCP_SERVERS} MCP servers: the shared ones plus its own. Remove one first.`,
    };
  }
  return null;
}

/** Refuses an edit of the stored server `name` that changes the bot it is for (to another bot, to shared, or from
 * shared to a bot), or null: the same check as an add, on the stored servers without that name plus the edited server.
 * An edit that keeps the owner changes no count, so it always passes. */
export function mcpServerEditRefusal(current: Record<string, unknown>, name: string, server: object): McpServersRefusal {
  if (ownerOf(current[name]) === ownerOf(server)) return null;
  const others = { ...current };
  delete others[name];
  return mcpServersRefusal(others, [{ server }]);
}

/** Refuses a bot's chosen server list on create and patch, or null when it fits: main's own bound, at most
 * MAX_BOT_MCP_SERVERS names as the route sends them, shared or a bot's own, stored or not. A chosen list only narrows
 * what the bot reaches (a turn mounts the names on it that serve the bot), so the bound also holds what the bot reaches
 * through it, with no need to look up who owns each name. */
export function botMcpSelectionRefusal(chosen: readonly string[]): McpServersRefusal {
  if (chosen.length > MAX_BOT_MCP_SERVERS) {
    return { status: 400, error: `Select at most ${MAX_BOT_MCP_SERVERS} MCP servers.` };
  }
  return null;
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

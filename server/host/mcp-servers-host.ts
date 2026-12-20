// Which config.json MCP servers each bot's turns start: every bot's and the bot's own, minus any that does not start.
import { existsSync } from "node:fs";
import { join } from "node:path";

import { writeFileAtomic } from "../atomic.ts";
import type { AppConfig, VaultKeyReader } from "../config.ts";
import { customMcpServers } from "../config.ts";
import type { McpServerSpec, StdioMcpSpec } from "../contracts.ts";
import { hasVaultKeyPointer, resolveVaultKeyValues, warnVaultKeyOff } from "../mcp/mcp-vault-keys.ts";
import { addBotMcpServer, claimBotMcpServers, withoutBotMcpServers, type BotMcpServerAdd } from "../mcp/mcp-bot-servers.ts";
import { AFTER_TIMEOUT_START_MS, createMcpHealth, nameList, toolLabel, type McpHealthDeps } from "../mcp/mcp-health.ts";
import { probeMcpServer, type McpProbeResult } from "../mcp/mcp-probe.ts";
import { MCP_RESTART_ENV, parseStoredMcpServer } from "../mcp/mcp-registry.ts";
import { commandServersFor } from "../mcp/mcp-server-cap.ts";
import { canUseMcpServer } from "../../shared/tool-scope.ts";

type Bot = { id: string; name: string; mcpServers?: string[]; toolScope?: unknown };

export interface McpServersHostDeps {
  dataDir: string;
  cfg(): AppConfig;
  persist(next: Record<string, unknown>): void;
  bots(): readonly Bot[];
  /** The organisation's MCP policy over a bot's servers. */
  policy<T extends object>(servers: Record<string, T>): Record<string, T>;
  /** One plain line for the person about `bot`. */
  tell(text: string, bot: { id: string; name: string }): void;
  /** Whether this bot's AI starts config.json servers at all. */
  startsServers(botId: string): boolean;
  /** Whether bots' turns run boxed here, each seeing only its own folders. */
  boxed(): boolean;
  start?: McpHealthDeps["start"];
  /** How a restart tests a command server as one bot's turns start it (tests swap it). `timeoutMs`: how long it may
   * take, the usual short wait when left out. */
  probe?(server: StdioMcpSpec, asBot: { id: string; cwd: string }, timeoutMs?: number): Promise<McpProbeResult>;
  /** Drops a server's sign-in: its tokens and any sign-in still open. */
  forgetSignIn?(name: string): void;
  /** #8623: reads a vault credential's key for a "vault:<id>" env value. */
  vaultKeys?: VaultKeyReader;
}

const CLAIMED_FILE = (dataDir: string) => join(dataDir, "mcp-bot-servers.json");

/** What the person hears once when servers in one bot's folder became that bot's own. */
export function claimedNotice(botName: string, names: readonly string[]): string {
  const tools = names.toSorted().map(toolLabel);
  return tools.length === 1
    ? `The ${tools[0]} tool only works for ${botName}, so it's off for your other bots.`
    : `The ${nameList(tools)} tools only work for ${botName}, so they're off for your other bots.`;
}

/** The enabled command servers this computer starts, by name, with the bot each is for. */
export function enabledCommandServers(cfg: AppConfig, keys?: VaultKeyReader): Record<string, StdioMcpSpec & { bot?: string }> {
  const out = commandServersFor(cfg.mcpServers, parseStoredMcpServer);
  // #8623: a "vault:<id>" key is read from the vault when the server starts.
  for (const [name, server] of Object.entries(out)) {
    if (!hasVaultKeyPointer(server.env)) continue;
    const resolved = resolveVaultKeyValues(server.env, keys?.read);
    for (const missing of resolved.missing) warnVaultKeyOff(name, missing);
    out[name] = { ...server, env: resolved.values };
  }
  return out;
}

export { MCP_RESTART_ENV };

/** An engine keeps a command server's process across turns and starts a new one only when its spec changes (Claude Code,
 * for its warm session), so a restart has to show in the spec. Counted since this server started: its processes go with it. */
export function withRestarts<T extends McpServerSpec>(servers: Record<string, T>, restarts: ReadonlyMap<string, number>): Record<string, T> {
  if (!restarts.size) return servers;
  return Object.fromEntries(Object.entries(servers).map(([name, server]) => {
    const count = restarts.get(name);
    return [name, count && "command" in server ? { ...server, env: { ...server.env, [MCP_RESTART_ENV]: String(count) } } : server];
  }));
}

export function createMcpServersHost(deps: McpServersHostDeps) {
  const configured = (bot: Bot): Record<string, McpServerSpec> => deps.policy(customMcpServers(deps.cfg(), bot.mcpServers, bot.id, deps.vaultKeys));
  /** None on an AI that starts no servers, and only those its tool selection reaches. */
  const started = (bot: Bot): string[] => (deps.startsServers(bot.id) ? Object.keys(configured(bot)).filter((name) => canUseMcpServer(bot.toolScope, name)) : []);
  /** Sagax has no bot-box wrap yet: a bot's command servers start from its own folder when it exists. */
  const asBot = (botId: string) => {
    const own = join(deps.dataDir, "workspaces", botId);
    return { id: botId, cwd: existsSync(own) ? own : deps.dataDir };
  };
  const probe = deps.probe ?? ((server: StdioMcpSpec, bot: { id: string; cwd: string }, timeoutMs?: number) =>
    probeMcpServer({ ...server, enabled: true }, timeoutMs, undefined, undefined, { asBot: bot }));
  const start: McpHealthDeps["start"] = deps.start ?? (async (_name, server, botId, afterTimeout) => {
    const result = await probe(server, asBot(botId), afterTimeout ? AFTER_TIMEOUT_START_MS : undefined);
    return result.ok ? { ok: true } : { ok: false, error: result.error, ...(result.reason === "timeout" ? { timeout: true as const } : {}) };
  });
  const checks = createMcpHealth({
    file: join(deps.dataDir, "mcp-health.json"),
    servers: () => enabledCommandServers(deps.cfg(), deps.vaultKeys),
    users: (name) => deps.bots().filter((bot) => started(bot).includes(name)),
    start,
    tell: deps.tell,
  });
  // Any change the checks hear about (a restart, an edit, turning it off or on) counts as a restart, so the next turn of
  // an engine that kept the old process starts a new one, off and on in one turn included.
  const restarts = new Map<string, number>();
  const health = {
    ...checks,
    changed(name: string): void {
      restarts.set(name, (restarts.get(name) ?? 0) + 1);
      checks.changed(name);
    },
    usable<T extends McpServerSpec>(botId: string, mounted: Record<string, T>): Record<string, T> {
      return withRestarts(checks.usable(botId, mounted), restarts);
    },
  };

  return {
    health,
    mounted: (bot: Bot): Record<string, McpServerSpec> => health.usable(bot.id, configured(bot)),
    /** Reloads an enabled command server: the next turn of every bot that uses it starts a new process with what is saved
     * today (keys, sign-in and all), and it is tested now as `botId`'s turns start it. Null when no such server runs here. */
    async restart(name: string, botId: string): Promise<McpProbeResult | null> {
      const server = enabledCommandServers(deps.cfg(), deps.vaultKeys)[name];
      if (!server) return null;
      health.changed(name);
      const { bot: _bot, ...spec } = server;
      try {
        return await probe(spec, asBot(botId));
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
      }
    },
    prepare: (bot: Bot): Promise<void> => health.prepare(bot.id, started(bot)),
    off: (bot: Bot) => health.off(bot.id, started(bot)),
    listing: <T extends { name: string }>(server: T): T & { offFor?: string[] } => {
      const offFor = health.offFor(server.name);
      return offFor.length ? { ...server, offFor } : server;
    },
    botAdd: (current: Record<string, unknown>, body: unknown, botId: string): BotMcpServerAdd => addBotMcpServer(current, body, botId, deps.dataDir, deps.boxed()),
    botDeleted(botId: string): void {
      const before = deps.cfg().mcpServers;
      const next = withoutBotMcpServers(before, botId);
      if (!next) return;
      deps.persist(next);
      for (const name of Object.keys(before ?? {})) {
        if (Object.hasOwn(next, name)) continue;
        deps.forgetSignIn?.(name);
      }
    },
    /** At start: the first time bots run boxed here, servers in one existing bot's folders become its own (said once);
     * then every server is checked. A server added after that stays as it was added. */
    boot(): void {
      if (deps.boxed() && !existsSync(CLAIMED_FILE(deps.dataDir))) {
        const bots = deps.bots();
        const claimed = claimBotMcpServers(deps.cfg().mcpServers, deps.dataDir, (botId) => bots.some((bot) => bot.id === botId));
        if (claimed) deps.persist(claimed.next);
        writeFileAtomic(CLAIMED_FILE(deps.dataDir), JSON.stringify({ claimedAt: Date.now() }), { mode: 0o600 });
        for (const [botId, names] of Object.entries(claimed?.claimed ?? {})) {
          const bot = bots.find((candidate) => candidate.id === botId);
          if (bot && bots.length > 1) deps.tell(claimedNotice(bot.name, names), bot);
        }
      }
      health.checkAll();
    },
  };
}

export type McpServersHost = ReturnType<typeof createMcpServersHost>;

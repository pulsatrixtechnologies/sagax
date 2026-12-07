// #1276 / #5927: how a compact prompt (a local model: pi on a local host's
// model, a chat engine on a model server of this network) mounts its MCP
// servers. One place for both drivers (pi.ts buildMcpServers,
// chat-mcp-servers.ts): the agents core and the bot's own pins listed whole,
// every other tool one search_tools / call_tool away on its own server.
import type { CompactPromptInput, McpServerSpec } from "../contracts.ts";
import { compactGateSearch } from "../mcp/mcp-gate-search.ts";
import { isPerspicaxBridge } from "./acp/grok-read-only-tools.ts";
import { compactToolsEnv } from "./agents-catalog.ts";

/** The agents mount of a compact prompt: the agents proxy lists the core and
 * the bot's pins, the rest behind its own search_tools / call_tool. */
export function compactAgentsMount<T extends { env: Record<string, string> }>(agents: T, compact: Pick<CompactPromptInput, "agents">): T {
  return { ...agents, env: { ...agents.env, SAGAX_COMPACT_TOOLS: compactToolsEnv(compact.agents) } };
}

/** The gate search of one of the bot's own servers in a compact prompt: a big
 * catalog lists whole only the tools the person's bots use (and the
 * Perspicax bridge's own core); a URL server keeps its proxy's directory. */
export function compactConnectorSearch(compact: Pick<CompactPromptInput, "pinned">, name: string, server: McpServerSpec | undefined, directory: boolean): ReturnType<typeof compactGateSearch> | undefined {
  if (directory) return undefined;
  return compactGateSearch(Object.hasOwn(compact.pinned, name) ? compact.pinned[name]! : [], isPerspicaxBridge(server));
}

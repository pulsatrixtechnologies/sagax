// The MCP servers a chat-completions turn mounts (moved out of
// chat-mcp-tools.ts, which runs them): the harness's own, then the person's,
// each behind the gate or directory its listing needs.
import type { CompactPromptInput, SendTurnInput } from "../contracts.ts";
import { gateServer, mcpStdioServer } from "../mcp/mcp-gate-config.ts";
import { connectorKeptGate, gateMaySearch } from "../mcp/mcp-gate-search.ts";
import { remoteMcpSpec } from "../mcp/mcp-http.ts";
import { canUseMcpServer, parseToolScope, type ToolScope } from "../../shared/tool-scope.ts";
import { agentsSearchedFromEnv } from "../../shared/searched-tool-call.ts";
import { compactAgentsMount, compactConnectorSearch } from "./compact-mounts.ts";

type ChatMcpServer = { command: string; args: string[]; env: Record<string, string> };

/** The MCP servers a chat turn mounts under its tool scope: the harness's
 * own (computer, browser, agents, data, messages), then the person's.
 * #5927: in a compact prompt (a model server of this network) they are
 * mounted as pi mounts them on a local model (compact-mounts.ts): the agents
 * core and the bot's pins listed whole, a big catalog of the bot's own
 * servers behind its gate's search; every tool stays one search away. */
export function chatMcpServers(integrations: SendTurnInput["integrations"], computerUse: boolean, toolScope: ToolScope | undefined, compact?: CompactPromptInput) {
  const parsed = parseToolScope(toolScope);
  if (!parsed.ok) throw new Error(parsed.error);
  const scope = parsed.scope;
  const servers: Array<[string, ChatMcpServer]> = [];
  /** URL servers this runtime searches rather than lists (mcp-directory.ts):
   * past the provider's tool limit, the session defers the rest. */
  const searchable = new Set<string>();
  const eligible = (server: string) => scope === undefined || canUseMcpServer(scope, server);
  if (computerUse && integrations?.localComputer && eligible("computer")) servers.push(["computer", integrations.localComputer]);
  if (computerUse && integrations?.browser && eligible("browser")) servers.push(["browser", integrations.browser]);
  if (integrations?.agents && eligible("agents")) {
    const agents = compact ? compactAgentsMount(integrations.agents, compact) : integrations.agents;
    servers.push(["agents", agents]);
    // #4527 lot C: the tools its session leaves out wait behind its own
    // call_tool, read as the tool it runs (scope, card, use count)
    if (agentsSearchedFromEnv((agents as { env?: Record<string, string> }).env)) searchable.add("agents");
  }
  if (integrations?.data && eligible("data")) servers.push(["data", integrations.data]);
  if (integrations?.messages && eligible("messages")) servers.push(["messages", integrations.messages]);
  const besideBrowser = servers.some(([, descriptor]) => descriptor === integrations?.browser);
  for (const [name, server] of Object.entries(integrations?.custom ?? {})) {
    if (!eligible(name)) continue;
    const remote = remoteMcpSpec(server) !== undefined;
    // #4527 lot D: a gate lists every tool but the ones the bot's session
    // leaves out (the rest behind its own search_tools / call_tool, read as
    // the tool it runs), and notes what the server offered, for the count.
    // A URL server keeps the proxy's directory over a big catalog.
    const kept = connectorKeptGate(integrations?.connectorsKept, name, { mount: true });
    // #1276 / #5927: a compact prompt lists whole only the tools its person's bots use
    const search = compact ? compactConnectorSearch(compact, name, server, remote) : kept.search;
    const stdio = search
      ? gateServer({ name, server, threadId: `chat-${name}`, budget: 0, nodeEnv: { ELECTRON_RUN_AS_NODE: "1" }, search, directory: remote,
        ...(kept.offered ? { offered: kept.offered } : {}), ...(scope ? { toolScope: scope } : {}) })
      : mcpStdioServer(server, { nodeEnv: { ELECTRON_RUN_AS_NODE: "1" }, ...(remote ? { directory: { name, ...(scope ? { toolScope: scope } : {}) } } : {}) });
    if (!stdio) throw new Error("MCP server configuration is invalid");
    if (remote || gateMaySearch(search)) searchable.add(name);
    servers.push([name, { command: stdio.command, args: stdio.args ?? [], env: stdio.env ?? {} }]);
  }
  if (servers.length > 32) throw new Error("MCP server count exceeds the 32-server limit");
  return { scope, servers, searchable, besideBrowser };
}

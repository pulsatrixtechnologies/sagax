// The proxy environment an engine process gets for a turn whose network
// traffic leaves through the person's computer (organization server, desktop
// bridge, server/desktop/desktop-egress.ts). The model API hosts, this server's own
// loopback and any base URL the engine is configured with stay direct.
import { egressEnvironment } from "../desktop/desktop-egress.ts";
import { isPersonLocalMcpHost } from "../people/personal-mcp-path.ts";

export function networkProxyEnvironment(proxy: { url: string; noProxy: string[] }, env: Record<string, string | undefined>): Record<string, string> {
  const configured = [env.ANTHROPIC_BASE_URL, env.OPENAI_BASE_URL]
    .map((value) => { try { return value ? new URL(value).hostname : ""; } catch { return ""; } });
  return egressEnvironment(proxy.url, [...proxy.noProxy, ...configured]);
}

/** Where the MCP facade an engine starts for one URL server of this turn
 * (`mcpStdioServer`, `gateServer`: their `sourceEnv`) takes its network settings.
 *
 * A personal MCP server on the person's own computer is mounted under a name
 * only this turn's egress proxy answers (server/people/personal-mcp-path.ts), so
 * its facade gets that proxy, and nothing else does: the engine itself, and every
 * other server of the turn, keep the network they always had. Undefined: the
 * facade keeps this process's own settings, as before. One function for every
 * engine whose URL servers ride a facade (an ACP engine, Pi, Muse Code); Claude
 * Code and Codex carry the proxy in their own environment already. */
export function facadeNetworkEnv(turn: { networkProxy?: { url: string; noProxy: string[] } }, server: unknown): Record<string, string> | undefined {
  if (!turn.networkProxy || !server || typeof server !== "object") return undefined;
  const url = (server as { url?: unknown }).url;
  if (typeof url !== "string") return undefined;
  let host: string;
  try { host = new URL(url).hostname; } catch { return undefined; }
  return isPersonLocalMcpHost(host) ? networkProxyEnvironment(turn.networkProxy, {}) : undefined;
}

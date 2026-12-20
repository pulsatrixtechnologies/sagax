// @ts-nocheck
/** remoteMcpServers (#1388). Pure move from server/index.ts. */
import { hasVaultKeyPointer, resolveVaultKeyValues, warnVaultKeyOff } from "../mcp/mcp-vault-keys.ts";
export type Host = Record<string, any>;

export function createRemoteMcpServers(getHost: () => Host): any {
function remoteMcpServers(names?: string[]) {
  const host = getHost();
  const { isRemoteMcpServer, parseStoredMcpServer } = host;

  const out: Record<string, StoredRemoteMcpServer> = {};
  for (const [name, raw] of Object.entries(host.cfg.mcpServers ?? {})) {
    if (names && !names.includes(name)) continue;
    const parsed = parseStoredMcpServer(name, raw);
    if (!parsed.ok || !isRemoteMcpServer(parsed.server)) continue;
    const server = parsed.server;
    // #8623: a "vault:<id>" header key is read from the vault when the call
    // is made; a deleted credential turns that key off, once said.
    if (hasVaultKeyPointer(server.headers)) {
      const resolved = resolveVaultKeyValues(server.headers, host.vaultKeyRead);
      for (const missing of resolved.missing) warnVaultKeyOff(name, missing);
      out[name] = { ...server, headers: resolved.values };
      continue;
    }
    out[name] = server;
  }
  return out;

}
  return remoteMcpServers;
}

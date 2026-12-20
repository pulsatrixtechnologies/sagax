// @ts-nocheck
/** persistMcpServers (#1388). Pure move from server/index.ts. */
import { forgetMcpKeys, forgetUnusedMcpKeys, mcpKeyPointers, storeMcpKeys } from "../mcp/mcp-key-storage.ts";
export type Host = Record<string, any>;

export function createPersistMcpServers(getHost: () => Host): any {
function persistMcpServers(next: Record<string, unknown>) {
  const host = getHost();
  const { saveConfig } = host;
  // #8623: the secret fields of the servers this save changes go to the
  // installation's vault entry (the person's own vault on a personal
  // installation); a server this save does not touch is left as it is.
  const vault = host.credentialVault;
  const principal = host.mcpKeyVaultPrincipal?.() ?? host.LOCAL_VAULT_PRINCIPAL;
  const before = host.cfg.mcpServers ?? {};
  const unsealed = next;
  const same = (name: string) => Object.hasOwn(before, name) && JSON.stringify(before[name]) === JSON.stringify(unsealed[name]);
  if (vault) next = storeMcpKeys(next, vault, principal, (name) => !same(name));
  let journal: (() => void) | undefined;
  try {
    journal = write(host, saveConfig, next);
  } catch (error) {
    // nothing was saved: the items made for this save go, the old ones stay
    if (vault) forgetMcpKeys(vault, principal, [...mcpKeyPointers(next)].filter((pointer) => !mcpKeyPointers(unsealed).has(pointer)));
    throw error;
  }
  host.cfg.mcpServers = next;
  journal?.();
  // a key that was replaced, or whose server is gone, leaves no item behind
  if (vault) forgetUnusedMcpKeys(vault, principal, before, next);
}
  return persistMcpServers;
}

/** Saves the list where this installation keeps it; returns what tells the admin journal, when the save is not a config.json one. */
function write(host: Host, saveConfig: (patch: Record<string, unknown>) => void, next: Record<string, unknown>): (() => void) | undefined {
  if (host.installationCapabilityStore?.hasMigrated("config-mcp-servers")) {
    const document = host.installationCapabilityStore.read();
    const previous = document.mcpServers ?? {};
    document.mcpServers = next;
    host.installationCapabilityStore.write(document);
    // not a config.json save: the admin journal is told here (mcp.update)
    return () => host.recordAdminConfigChange({ mcpServers: previous }, { mcpServers: next });
  }
  // Do not reload the provider fleet: integrations are assembled from cfg at
  // the next turn boundary. The caller sets cfg.mcpServers directly, which also
  // clears the final entry; Object.assign(loadConfig()) would leave it stale
  // when an empty section is omitted by an older config file.
  saveConfig({ mcpServers: next });
  return undefined;
}

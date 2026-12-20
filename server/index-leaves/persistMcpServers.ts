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
  const made = [...mcpKeyPointers(next)].filter((pointer) => !mcpKeyPointers(unsealed).has(pointer));
  let journal: (() => void) | undefined;
  try {
    journal = write(host, saveConfig, next, made.length > 0);
  } catch (error) {
    // nothing was saved: the items made for this save go, the old ones stay
    // (one whose removal fails here goes at the next start, forgetOrphanMcpKeys)
    if (vault) forgetMcpKeys(vault, principal, made);
    throw error;
  }
  host.cfg.mcpServers = next;
  journal?.();
  // a key that was replaced, or whose server is gone, leaves no item behind
  if (vault) forgetUnusedMcpKeys(vault, principal, before, next);
}
  return persistMcpServers;
}

/** Saves the list where this installation keeps it; returns what tells the admin journal, when the save is not a config.json one.
 * `sealed`: this save moved a key to the vault. */
function write(host: Host, saveConfig: (patch: Record<string, unknown>) => void, next: Record<string, unknown>, sealed: boolean): (() => void) | undefined {
  try {
    if (host.installationCapabilityStore?.hasMigrated("config-mcp-servers")) {
      const document = host.installationCapabilityStore.read();
      const previous = document.mcpServers ?? {};
      document.mcpServers = next;
      host.installationCapabilityStore.write(document);
      // not a config.json save: the admin journal is told here (mcp.update)
      return () => host.recordAdminConfigChange({ mcpServers: previous }, { mcpServers: next });
    }
  } catch {
    // The installation's store is not usable now (vault key not ready). A
    // save that sealed nothing falls through to config.json, as it always
    // did. One that just moved a key to the vault stops here instead: the
    // caller removes the new item and the configuration stays as it was.
    if (sealed) throw new Error("The MCP servers could not be saved: the installation's store cannot be read or written now. Nothing changed; try again once the credential vault is available.");
  }
  // Do not reload the provider fleet: integrations are assembled from cfg at
  // the next turn boundary. The caller sets cfg.mcpServers directly, which also
  // clears the final entry; Object.assign(loadConfig()) would leave it stale
  // when an empty section is omitted by an older config file.
  saveConfig({ mcpServers: next });
  return undefined;
}

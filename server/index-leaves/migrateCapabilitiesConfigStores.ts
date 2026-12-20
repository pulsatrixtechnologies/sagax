// @ts-nocheck
/** migrateCapabilitiesConfigStores (#1388). Pure move from server/index.ts. */
import { discoverBotPluginIds, discoverPersonIds } from "../capabilities/capabilities-store-migration.ts";
import { makeInstallationCapabilityBridge, setInstallationCapabilityBridge } from "../capabilities/installation-capability-bridge.ts";
import { forgetMcpKeys, forgetOrphanMcpKeys, mcpKeyPointers, storeMcpKeys } from "../mcp/mcp-key-storage.ts";
export type Host = Record<string, any>;

export function createMigrateCapabilitiesConfigStores(getHost: () => Host): any {
function migrateCapabilitiesConfigStores() {
  const host = getHost();
  const { DATA_DIR, saveConfig, store } = host;
  try {
    host.migrateGithubCredentials();
    const result = host.migrateCapabilitiesStores({
      dataDir: DATA_DIR,
      bots: host.botCapabilityStore,
      installation: host.installationCapabilityStore,
      botIds: () => [...new Set([...store.bots.map((bot) => bot.id), ...discoverBotPluginIds(DATA_DIR)])],
      personIds: () => discoverPersonIds(DATA_DIR),
      assignedSkillsFor: (botId) => host.store.bot(botId)?.assignedSkills ?? [],
      readMcpServers: () => (host.cfg.mcpServers ?? {}) as Record<string, unknown>,
      clearMcpServers: () => {
        saveConfig({ mcpServers: {} });
        host.cfg.mcpServers = {};
      },
      githubCredentialsMigrated: () => host.githubCredentialsMigrated
    });
    setInstallationCapabilityBridge(makeInstallationCapabilityBridge(host.installationCapabilityStore));
    // whether cfg.mcpServers is the whole shared list, read without error
    let listRead = true;
    try {
      if (host.installationCapabilityStore.hasMigrated("config-mcp-servers")) {
        host.cfg.mcpServers = host.installationCapabilityStore.read().mcpServers as typeof host.cfg.mcpServers;
      }
    } catch {
      // vault not ready: keep config.json mcpServers until the next call
      listRead = false;
    }
    // #8623: secrets still in clear in the shared list move to the
    // installation's vault entry, which every turn allowed to use the server
    // reads: who can use a server never changes here. Run again at each
    // start, it finds only pointers. A failure leaves the list as it was.
    const saved = host.cfg.mcpServers;
    if (saved && host.credentialVault) {
      const principal = host.mcpKeyVaultPrincipal?.() ?? host.LOCAL_VAULT_PRINCIPAL;
      let sealed = saved;
      try {
        sealed = storeMcpKeys(saved, host.credentialVault, principal);
        if (saved !== sealed) host.persistMcpServers(sealed);
      } catch {
        // when only the journal failed the list is saved and its pointers are in use
        if (host.cfg.mcpServers !== sealed || sealed === saved) {
          forgetMcpKeys(host.credentialVault, principal, [...mcpKeyPointers(sealed)].filter((pointer) => !mcpKeyPointers(saved).has(pointer)));
          // never the key, nor the reason a vault gives: only that the move waits
          console.warn("[mcp-keys] the saved MCP server keys could not be moved to the credential vault; they stay where they were until the next start");
        }
      }
    }
    // An item whose removal failed on an earlier run (a refused write, then
    // a refused rollback) goes now. Only against a list read without error:
    // a list that could not be read would make every key look unused.
    if (host.credentialVault && listRead) {
      forgetOrphanMcpKeys(host.credentialVault, host.mcpKeyVaultPrincipal?.() ?? host.LOCAL_VAULT_PRINCIPAL, "shared", host.cfg.mcpServers ?? {});
    }
    if (result.imported.length) {
      console.log(`[capabilities-stores] migrated ${result.imported.length} source(s) into bot/person/installation stores`);
    }
  } catch (error) {
    console.warn(`[capabilities-stores] migration deferred: ${(error as { code?: string })?.code ?? (error instanceof Error ? error.message : "unreadable")}`);
  }

}
  return migrateCapabilitiesConfigStores;
}

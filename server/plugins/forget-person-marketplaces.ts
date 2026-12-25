// What account deletion does with a list of plugin marketplaces
// (plugin-marketplaces.ts, forgetPerson).
import { rmSync } from "node:fs";

import { notePluginFolderChanged } from "../sandbox/sandbox-plugin-digests.ts";

interface MarketplaceList {
  marketplaces: Record<string, { addedBy?: string; visibility?: "org" | "private" }>;
  installed: Record<string, { marketplace: string }>;
}

/** Their private ones go, copy included. A shared or used one stays without
 * their id. True when the list changed. */
export function forgetPersonMarketplaces(
  state: MarketplaceList,
  principalId: string,
  usedByBots: (name: string) => readonly string[],
  repoDir: (name: string) => string,
): boolean {
  const who = principalId.trim().toLowerCase();
  let changed = false;
  for (const [name, market] of Object.entries(state.marketplaces)) {
    if (market.addedBy?.toLowerCase() !== who) continue;
    changed = true;
    const used = Object.values(state.installed).some((plugin) => plugin.marketplace === name) || usedByBots(name).length > 0;
    if (market.visibility === "org" || used) {
      const { addedBy: _addedBy, ...kept } = market;
      state.marketplaces[name] = kept;
      continue;
    }
    delete state.marketplaces[name];
    rmSync(repoDir(name), { recursive: true, force: true });
    notePluginFolderChanged(repoDir(name));
  }
  return changed;
}

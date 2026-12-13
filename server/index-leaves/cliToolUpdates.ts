import { join } from "node:path";
import { latestPackageVersion } from "../capabilities/capability-updates.ts";
import { cliUpdatesFromRegistry, runNpmSelfUpdate } from "../cli-tool-update.ts";
import { BUILT_IN_DRIVERS } from "../drivers/builtIn.ts";
import { isAppInstalledCli, npmPackageOf } from "../engines/engine-install.ts";
import type { ProviderRegistry } from "../harness/registry.ts";

export function createHostCliToolUpdates(
  dataDir: string,
  registry: Pick<ProviderRegistry, "cliTarget" | "lastSnapshot">,
  pinned: (instanceId: string) => boolean,
  cliProbeEnvironment: () => NodeJS.ProcessEnv,
) {
  return cliUpdatesFromRegistry({
    target: (instanceId) => registry.cliTarget(instanceId),
    driver: (kind) => BUILT_IN_DRIVERS.find((item) => item.driverKind === kind),
    snapshot: (instanceId) => registry.lastSnapshot(instanceId),
    appCopy: isAppInstalledCli,
    pinned,
    packageOf: npmPackageOf,
    appRoot: join(dataDir, "tools"),
    latest: (pkg) => latestPackageVersion({ registry: "npm", name: pkg }),
    run: (plan) => runNpmSelfUpdate(plan, cliProbeEnvironment()),
  });
}

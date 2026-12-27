/** What the shared Local VM's routes run (#1388): runSharedAction moved from
 * server/index.ts, and the folder a person shares with one desktop (#9879). */
import { SHARED_LOCAL_VM_TARGET, setupCommands } from "../computer/container-computer.ts";
import { changeSharedFolder } from "../computer/desktop-shared-folder.ts";
import type { LocalComputerRouteDeps } from "../routes/local-computer.ts";

export type Host = Record<string, any>;

export function createLocalVmActions(getHost: () => Host): Pick<LocalComputerRouteDeps, "runSharedAction" | "shareFolder"> {
  return {
    runSharedAction: async (action, auth) => {
      const host = getHost();
      if (action === "pull") host.localVmImageBusy = true;
      else host.localVmLifecycleBusy.add(SHARED_LOCAL_VM_TARGET.key);
      try {
        // the host's containerComputerAction adds the saved memory and CPU
        const status = await host.containerComputerAction(action, undefined, undefined, SHARED_LOCAL_VM_TARGET);
        if (action === "run" || action === "start") {
          host.localVmSeen.add(SHARED_LOCAL_VM_TARGET.key);
        }
        return {
          ...host.localVmViewerStatus(status, auth),
          commands: setupCommands(status.runtime, process.platform, SHARED_LOCAL_VM_TARGET)
        };
      } finally {
        if (action === "pull") host.localVmImageBusy = false;
        else host.localVmLifecycleBusy.delete(SHARED_LOCAL_VM_TARGET.key);
      }
    },
    shareFolder: async (botId, folder, auth, change, busy) => {
      const host = getHost();
      const target = botId ? host.localVmTargetForBot(botId) : SHARED_LOCAL_VM_TARGET;
      if (!busy) host.localVmLifecycleBusy.add(target.key);
      try {
        const status = await changeSharedFolder(target, folder, {
          busy,
          status: verifyAbsence => host.containerComputerStatus(undefined, undefined, target, { probeDesktop: false, verifyAbsence }),
          act: (action) => host.containerComputerAction(action, undefined, undefined, target),
        }, change);
        if (status.container === "running") host.localVmIdleFor(target).touch();
        return { ...host.localVmViewerStatus(status, auth), commands: setupCommands(status.runtime, process.platform, target) };
      } finally {
        if (!busy) host.localVmLifecycleBusy.delete(target.key);
      }
    },
  };
}

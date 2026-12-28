/** What server/index.ts decides from whether a Local VM exists (#9880). */
import { desktopExists, type ContainerComputerStatus } from "../computer/local-vm-target.ts";

/** The Local VM as a place to open a terminal in, or null when there is none. */
export function localVmTerminalPlace(status: ContainerComputerStatus, hostLabel: string) {
  if (!desktopExists(status)) return null;
  return status.container === "running"
    ? { hostLabel, status: "online" as const }
    : { hostLabel, status: "offline" as const, statusNote: "La VM locale est arrêtée; démarre-la avant d'ouvrir le terminal." };
}

/** Whether the scheduled update has a desktop to create again. */
export const localVmImageIsOlder = (status: ContainerComputerStatus) => desktopExists(status) && !status.imageMatches;

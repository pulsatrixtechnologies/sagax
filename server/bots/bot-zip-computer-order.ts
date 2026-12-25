// A bot order in a package (D-20261207-056). computers, vm and cloud travel.
// computer:<key> travels only when that computer is the importer's.
import { CLOUD_TOKEN, COMPUTERS_TOKEN, VM_TOKEN, cleanBotOrderTokens, computerFromOrder } from "../../shared/computer-order.ts";
import { memberImportReset } from "../routes/bot-catalog.ts";
import { autoOnlyDestination } from "../surface.ts";

export function importHostPlace(
  hostSettings: { computer?: unknown; computerOrder?: unknown; browser?: boolean; alwaysAllow?: string[] },
  owned?: Set<string> | null,
): { computer?: "off" | "local" | "cloud" | "vm"; computerOrder?: string[]; browser?: boolean; alwaysAllow?: string[] } {
  const raw = Array.isArray(hostSettings.computerOrder) ? hostSettings.computerOrder.filter((item): item is string => typeof item === "string") : [];
  const cleaned = cleanBotOrderTokens(raw);
  const kept = cleaned.filter((token) => token === COMPUTERS_TOKEN || token === VM_TOKEN || token === CLOUD_TOKEN || (owned ? owned.has(token.slice("computer:".length)) : false));
  const place = kept.length ? {
    ...(computerFromOrder(kept) ? { computer: computerFromOrder(kept) } : {}),
    computerOrder: kept,
  } : {};
  const worksOn = kept.length ? undefined : autoOnlyDestination(hostSettings.computer);
  return {
    ...place,
    ...(worksOn ? { computer: worksOn } : {}),
    ...(hostSettings.browser !== undefined ? { browser: hostSettings.browser } : {}),
    ...(hostSettings.alwaysAllow ? { alwaysAllow: hostSettings.alwaysAllow } : {}),
  };
}

/** Host computer fields that travel with a package. A member's copy keeps
 * this bot's desk choice and drops the admin's cloud, folder, and servers. */
export function importedHostComputerPatch(input: {
  asMember: boolean;
  hostSettings: {
    cloudBackend?: string;
    autoStartVps?: boolean;
    keepDesktopRunning?: boolean;
    cwd?: string;
    browserProfile?: string;
    mcpServers?: readonly string[];
  };
  cwdUsable?: (path: string) => boolean;
  browserProfileExists?: (id: string) => boolean;
}): {
  cloudBackend?: string;
  autoStartVps?: boolean;
  keepDesktopRunning?: boolean;
  cwd?: string;
  browserProfile?: string;
  mcpServers?: readonly string[];
} {
  const host = input.hostSettings;
  const desk = host.keepDesktopRunning === true || host.keepDesktopRunning === false
    ? { keepDesktopRunning: host.keepDesktopRunning }
    : {};
  if (input.asMember) return { ...memberImportReset(), ...desk };
  return {
    ...(host.cloudBackend ? { cloudBackend: host.cloudBackend } : {}),
    ...(host.autoStartVps !== undefined ? { autoStartVps: host.autoStartVps } : {}),
    ...desk,
    ...(host.cwd && (input.cwdUsable?.(host.cwd) ?? true) ? { cwd: host.cwd } : {}),
    ...(host.browserProfile && (input.browserProfileExists?.(host.browserProfile) ?? true) ? { browserProfile: host.browserProfile } : {}),
    ...(host.mcpServers ? { mcpServers: host.mcpServers } : {}),
  };
}

/** Each folder asked once: a folder the system guards may ask the person. */
export function askedOnce(usable: (path: string) => boolean): (path: string) => boolean {
  const known = new Map<string, boolean>();
  return (path) => {
    if (!known.has(path)) known.set(path, usable(path));
    return known.get(path)!;
  };
}

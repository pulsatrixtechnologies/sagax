// A bot order in a package (D-20261207-056). computers, vm and cloud travel.
// computer:<key> travels only when that computer is the importer's.
import { CLOUD_TOKEN, COMPUTERS_TOKEN, VM_TOKEN, cleanBotOrderTokens, computerFromOrder } from "../../shared/computer-order.ts";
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

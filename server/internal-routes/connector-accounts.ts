import type { InternalCapabilityView } from "../routes/internal-route.ts";
import type { InternalRoutesHostDeps } from "./host.ts";

/** The accounts a turn's connector tools see: the person's engine accounts,
 * and their own iCloud calendars where that narrower rule allows them. */
export function connectorAccountsForTurn(deps: Pick<InternalRoutesHostDeps,
  "connectorRegistry" | "connectorsTurnPrincipal" | "icloudForTurn" | "internalCapabilityIsActive">, person: string, capability: InternalCapabilityView) {
  const { botId, threadId } = capability;
  return [...deps.connectorRegistry().accounts(person), ...deps.icloudForTurn(person, botId, threadId,
    () => deps.internalCapabilityIsActive(capability) && deps.connectorsTurnPrincipal(botId, threadId) === person)];
}

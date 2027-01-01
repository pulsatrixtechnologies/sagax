import type { InternalCapabilityView } from "../routes/internal-route.ts";
import type { ConnectorAccount } from "../connectors/types.ts";
import type { createIcloudForTurn } from "../index-leaves/icloudForTurn.ts";

// Named here, not taken from ./host.ts, which imports this module.
type Deps = {
  connectorRegistry(): { accounts(person: string): ConnectorAccount[] };
  connectorsTurnPrincipal(botId: string, threadId: string): string;
  icloudForTurn: ReturnType<typeof createIcloudForTurn>;
  internalCapabilityIsActive(capability: InternalCapabilityView): boolean;
};

/** The accounts a turn's connector tools see: the person's engine accounts,
 * and their own iCloud calendars where that narrower rule allows them. */
export function connectorAccountsForTurn(deps: Deps, person: string, capability: InternalCapabilityView) {
  const { botId, threadId } = capability;
  return [...deps.connectorRegistry().accounts(person), ...deps.icloudForTurn(person, botId, threadId,
    () => deps.internalCapabilityIsActive(capability) && deps.connectorsTurnPrincipal(botId, threadId) === person)];
}

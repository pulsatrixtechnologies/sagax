import { threadOwner } from "../threads/thread-privacy.ts";
import { icloudAccount } from "../connectors/hosts/icloud-host.ts";
import type { InternalCapabilityView } from "../routes/internal-route.ts";
import type { InternalRoutesHostDeps } from "./host.ts";

// The standard engine accounts can also be used on shared bots. Keep this
// narrower check common to the prompt, discovery and the approved call.
export function icloudForTurn(deps: Pick<InternalRoutesHostDeps, "connectorThread" | "samePerson" | "effectiveBotOwner"
  | "cloudGuestDriven" | "personDirectTurn" | "store" | "IDENTITY" | "principals" | "personConnections" | "botmailConfined">,
  person: string, botId: string, threadId: string, directory: InternalRoutesHostDeps["perspicaxDirectory"], active: () => boolean) {
  return icloudAccount(person, deps.personConnections, () => {
    if (!active() || deps.cloudGuestDriven(threadId) || deps.botmailConfined.withheld(threadId)) return false;
    const thread = deps.connectorThread(botId, threadId);
    if (!thread || thread.group || !deps.samePerson(person, deps.effectiveBotOwner(thread.bot))
      || !deps.personDirectTurn(thread.bot, threadId)) return false;
    if (!deps.samePerson(person, threadOwner(deps.store.taskByThread(botId, threadId), person))) return false;
    if (deps.IDENTITY.kind !== "perspicax") return true;
    const principal = deps.principals.byId(person);
    if (!principal?.subject || principal.disabledAt != null || principal.erasedAt != null) return false;
    const listed = directory()?.directory()?.people.find(entry => entry.sub === principal.subject!.sub);
    return listed?.status === "active" && listed.kind !== "service" && listed.type !== "service";
  });
}

export function connectorAccountsForTurn(deps: InternalRoutesHostDeps, person: string, capability: InternalCapabilityView) {
  const { botId, threadId } = capability;
  const own = icloudForTurn(deps, person, botId, threadId, deps.perspicaxDirectory,
    () => deps.internalCapabilityIsActive(capability) && deps.connectorsTurnPrincipal(botId, threadId) === person);
  return [...deps.connectorRegistry().accounts(person), ...own];
}

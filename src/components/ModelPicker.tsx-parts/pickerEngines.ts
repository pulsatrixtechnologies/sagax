// The engines the model menu offers one person (src/components/ModelPicker.tsx).
import type { InstanceInfo } from "@/state/store";
import { keptForComputerModels, type HealthContext } from "@/lib/model-health";
import { engineHidden, engineOffer, type EngineOfferContext } from "../../../shared/offered-engines";
import { orgRefusesEngine } from "../OrgHostToolsNote";

/** On an organization server: the engines the organization allows, minus
 * the ones it hid (D-20261126-018: kept only for what is already on them, a
 * conversation on a backup can still go back to its bot's own engine), the
 * ones it refuses and the ones it did not give the person. [M-20261215-007]
 * An engine not given to the person still runs the models of their own
 * computer: it stays, for those models alone (buildSections.ts). Solo:
 * every configured engine. */
export function pickerEngines(input: {
  configured: readonly InstanceInfo[];
  offer: EngineOfferContext;
  /** The engine of the model in use. */
  selected: string;
  /** The bot's own engine. */
  ownEngine: string | undefined;
  health: HealthContext;
}): InstanceInfo[] {
  const { configured, offer, selected, ownEngine, health } = input;
  if (!offer.organization) return [...configured];
  return configured.filter((instance) => {
    const offered = engineOffer(offer, instance.instanceId);
    if (offered === "notAllowed") return false;
    if (instance.instanceId === selected) return true;
    if (engineHidden(offer, instance.instanceId) && instance.instanceId !== ownEngine) return false;
    if (orgRefusesEngine(instance)) return false;
    return offered !== "notGiven" || keptForComputerModels(instance, health);
  });
}

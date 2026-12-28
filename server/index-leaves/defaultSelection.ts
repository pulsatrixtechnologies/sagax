// @ts-nocheck
/** defaultSelection (#1388). Pure move from server/index.ts. */
import { openAIReplacement } from "../drivers/openai-retired-models.ts";
import { selectDefaultModelSelection } from "../models/default-model-selection.ts";
export type Host = Record<string, any>;

export function createDefaultSelection(getHost: () => Host): any {
async function defaultSelection(saved: ModelSelection | null = getHost().cfg.defaultModelSelection ?? null, instances?: readonly SelectableInstance[]) {
  const host = getHost();
  if (host.hostedModels) return host.hostedModels.select(saved ?? undefined);
  return selectDefaultModelSelection(host.selectableInstances<SelectableInstance>(instances ?? await host.registry.describe()), saved ?? undefined, {
    company: (instanceId) => host.managedDesktop.owns(instanceId),
    // a new bot starts on an engine the organization allows
    refusal: (instance) => host.policyModelRefusal(instance) ?? host.orgEngineAllowRefusal(instance.instanceId) ?? host.orgEngineHiddenRefusal(instance.instanceId),
    // a saved OpenAI model that vendor shut down, only at OpenAI's own address
    replacement: (model, instanceId) => {
      const row = host.providerConfigs?.()?.[instanceId];
      const url = row && typeof row.config === "object" && row.config ? row.config.url : undefined;
      return openAIReplacement(url, model);
    },
  });
}
  return defaultSelection;
}

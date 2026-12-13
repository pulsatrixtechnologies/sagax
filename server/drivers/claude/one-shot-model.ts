// D-20261210-017: the model a Claude one-shot call (skill review, memory
// upkeep, summaries, titles) runs on is the account's own small model, read
// from the list that account offers now, never an id written in the code.
// Small is what the product's tier table files under "fast" for this engine
// (tierOfModel, server/models/model-auto.ts: for Claude, the Haiku line, while
// a Sonnet row stands for coding), newest version first. A hosted catalog
// (`managedModels`) keeps its first row, as its operator lists it. Rows the
// tier table never ranks (custom, local, a server on this network, an
// unverified placeholder) are not candidates.
import type { ModelCatalog } from "../../contracts.ts";
import { compareVersionsDesc, tierOfModel } from "../../models/model-auto.ts";
import { DRIVER_KIND } from "./config.ts";

/** The small model of `listed`, or null when it lists none (the call is skipped). */
export function claudeOneShotModel(listed: Pick<ModelCatalog, "options">, managedModels?: readonly string[]): string | null {
  if (managedModels?.length) return managedModels[0]!;
  const small = listed.options
    .filter((option) => !option.custom && !option.local && !option.localNetwork && !/unverified/i.test(option.label))
    .filter((option) => tierOfModel(DRIVER_KIND, option.id) === "fast");
  return small.toSorted((a, b) => compareVersionsDesc(a.id, b.id))[0]?.id ?? null;
}

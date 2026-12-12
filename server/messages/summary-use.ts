/** Whether a chosen summary model may run. Off the provider list, unassigned,
 * or refused by provider policy never runs. A use also needs a writer that
 * can make a one-off text call. A refusal is a sentence, never another model. */
import type { SummaryModel } from "../../shared/summary-choice.ts";

export const SUMMARY_OFF_LIST = "Choose a model from the provider list.";
export const SUMMARY_UNASSIGNED = "This model is not assigned to this workspace. Choose one of its company models.";
export const SUMMARY_CANNOT_WRITE = "This model cannot write a summary.";

export function summaryOnList(offered: readonly SummaryModel[], choice: SummaryModel): boolean {
  return offered.some((row) => row.instanceId === choice.instanceId && row.model === choice.model);
}

/** Save checks the list, the assignment and provider policy. Use also passes
 * `writer`: null when the engine is gone, or whether it is on and can write. */
export function summaryChoiceRefusal(input: {
  choice: SummaryModel;
  offered: readonly SummaryModel[];
  assigned: boolean;
  policyRefusal?: string;
  writer?: { enabled: boolean; canWrite: boolean } | null;
}): string | null {
  if (!summaryOnList(input.offered, input.choice)) return SUMMARY_OFF_LIST;
  if (!input.assigned) return SUMMARY_UNASSIGNED;
  if (input.policyRefusal) return input.policyRefusal;
  if (input.writer && (!input.writer.enabled || !input.writer.canWrite)) return SUMMARY_CANNOT_WRITE;
  if (input.writer === null) return SUMMARY_CANNOT_WRITE;
  return null;
}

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

/** The one answer to "may this model write a summary for this viewer?":
 * null, or the sentence that refuses it. The list a person is offered is
 * every model this says null for (summaryWritersForViewer), and the save and
 * every run (a title, follow-up suggestions, a compaction) ask it for the
 * chosen model (writerRefusal), so a model that is shown can be saved, and a
 * model that is saved is the one that runs.
 *
 * `offered` is the catalog this viewer sees, with the engines that can write.
 * `writer` is the live engine of a choice that is not on it: null when it is
 * gone, else whether it is on and can write, so the sentence says why. A
 * listed model needs none: the list is the write test. */
export function summaryChoiceRefusal(input: {
  choice: SummaryModel;
  offered: readonly SummaryModel[];
  assigned: boolean;
  policyRefusal?: string;
  writer?: { enabled: boolean; canWrite: boolean } | null;
}): string | null {
  const cannotWrite = input.writer === null || (input.writer !== undefined && (!input.writer.enabled || !input.writer.canWrite));
  if (!summaryOnList(input.offered, input.choice)) {
    if (cannotWrite) return SUMMARY_CANNOT_WRITE;
    if (!input.assigned) return SUMMARY_UNASSIGNED;
    return input.policyRefusal || SUMMARY_OFF_LIST;
  }
  if (!input.assigned) return SUMMARY_UNASSIGNED;
  if (input.policyRefusal) return input.policyRefusal;
  if (cannotWrite) return SUMMARY_CANNOT_WRITE;
  return null;
}

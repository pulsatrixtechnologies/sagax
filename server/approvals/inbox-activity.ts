import { decisionSealFields, personsOwnDecision, type DecisionRow } from "../decision-log.ts";
import { hashJournalLink, JOURNAL_GENESIS } from "../encryption/journal-seal.ts";
import type { JournalChain } from "../action-journal.ts";

export function inboxDecisionVisible(
  row: DecisionRow,
  principalId: string,
  owns: (botId: string | undefined, threadId: string) => boolean,
  confidential: (threadId: string) => boolean,
): boolean {
  if (!personsOwnDecision(principalId)(row)) return false;
  if (owns(row.botId, row.threadId)) return true;
  return !confidential(row.threadId) && row.actor?.kind === "session"
    && row.actor.userId?.toLowerCase() === principalId.toLowerCase();
}

/** Keep the original seals. A personal export can have gaps in the global
 * chain, and rows without a retained decision cannot be attributed. */
export function inboxJournalExport(
  chain: JournalChain,
  decisions: readonly DecisionRow[],
  visible: (row: DecisionRow) => boolean,
): JournalChain & { partial: true } {
  const fields = new Map<string, boolean>();
  for (const row of decisions) {
    const key = hashJournalLink(decisionSealFields(row), JOURNAL_GENESIS);
    fields.set(key, fields.get(key) !== false && visible(row));
  }
  return { ...chain, partial: true, entries: chain.entries.filter((link) => fields.get(hashJournalLink(link, JOURNAL_GENESIS)) === true) };
}

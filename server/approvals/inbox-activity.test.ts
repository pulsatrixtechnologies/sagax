import { expect, it } from "vitest";
import { decisionSealFields, type DecisionRow } from "../decision-log.ts";
import { hashJournalLink, JOURNAL_GENESIS, sealLink } from "../encryption/journal-seal.ts";
import { inboxDecisionVisible, inboxJournalExport } from "./inbox-activity.ts";

const row = (person: string, bot: string, threadId: string, tool: string): DecisionRow => ({
  at: "2026-12-09T12:00:00.000Z", botId: bot, threadId, tool, decision: "user-approved", source: "user",
  actor: { kind: "session", sessionId: "fixture", label: "Browser", userId: person },
});

it("retains own actions and excludes other actors and private threads from a personal export", () => {
  const decisions = [
    row("pr_ada", "alpha", "own", "first"),
    row("pr_beck", "alpha", "own", "foreign-actor"),
    row("pr_beck", "beta", "another", "foreign-bot"),
    row("pr_ada", "beta", "sealed", "foreign-confidential"),
    row("pr_ada", "beta", "shared", "own-shared-answer"),
    row("pr_ada", "alpha", "own", "ambiguous"),
    row("pr_beck", "alpha", "own", "ambiguous"),
  ];
  const visible = (decision: DecisionRow) => inboxDecisionVisible(decision, "pr_ada", (bot) => bot === "alpha", (thread) => thread === "sealed");
  let previous = JOURNAL_GENESIS;
  const entries = decisions.map((decision) => {
    const link = sealLink(previous, decisionSealFields(decision));
    previous = link.hash;
    return link;
  });
  const exported = inboxJournalExport({ version: 1, genesis: JOURNAL_GENESIS, entries }, decisions, visible);
  expect(exported.partial).toBe(true);
  expect(exported.entries).toEqual([entries[0], entries[4]]);
  expect(exported.entries.every((entry) => hashJournalLink(entry, entry.prev) === entry.hash)).toBe(true);
});

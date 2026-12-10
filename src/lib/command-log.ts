// The command log of a coding agent (lot 4b, D-20261209-007, -008, -010):
// what the server already knows of one command, read off its tool row and
// nothing more. A value the row does not carry stays absent: no guessed code,
// no guessed folder, no decision the row does not name.
import type { CodingRow, CodingStep, Tool } from "@/lib/coding-chat";
import type { CommandAllowRule } from "../../shared/command-allowlist";
import { autoApprovalReason } from "../../shared/auto-approval-reason";

/** The decision that applied to one command, as its row records it. */
export interface CommandDecision {
  outcome: "allowed" | "refused";
  /** The rule behind it: the person's rule text, when the row names one. */
  rule?: string;
  /** What answered it: a saved command permission, a rule, or another automatic source. */
  by: "saved" | "rule" | "auto";
  /** The decision log's source, for the "auto" wording. */
  source?: string;
}

/** The decision a call's row carries: a rule that refused or allowed it, or
 * the automatic answer (`tool.autoApproval`). A call the person answered on a
 * card has none here: the row does not say which call the card was for. */
export function commandDecision(tool: Tool): CommandDecision | undefined {
  const notice = tool.ruleNotice;
  if (notice?.outcome === "denied") return { outcome: "refused", by: "rule", ...(notice.when ? { rule: notice.when } : {}) };
  if (notice?.outcome === "approved") return { outcome: "allowed", by: "rule", ...(notice.when ? { rule: notice.when } : {}) };
  const auto = tool.autoApproval;
  if (!auto) return undefined;
  const reason = autoApprovalReason(auto.source);
  if (reason === "command") return { outcome: "allowed", by: "saved", source: auto.source };
  if (reason === "rule") return { outcome: "allowed", by: "rule", source: auto.source, ...(auto.rule ? { rule: auto.rule } : {}) };
  return { outcome: "allowed", by: "auto", source: auto.source };
}

type CommandStep = Extract<CodingStep, { kind: "command" }>;
export type CommandPhase = "running" | "failed" | "done";

/** A command is running while its row carries no result at all. */
export function commandPhaseOf(step: CommandStep): CommandPhase {
  if (step.ok === false || (step.exitCode !== undefined && step.exitCode !== 0)) return "failed";
  if (step.ok === undefined && step.output === undefined && step.exitCode === undefined) return "running";
  return "done";
}

/** The log's own reading of the rows: the commands that are finished (D-20261209-010) and the one still running, apart. */
export function commandLog(rows: readonly CodingRow[], live: boolean): { finished: CommandStep[]; failed: number; running: CommandStep[] } {
  const finished: CommandStep[] = [];
  const running: CommandStep[] = [];
  let failed = 0;
  for (const row of rows) {
    if (row.kind !== "step" || row.step.kind !== "command") continue;
    const phase = commandPhaseOf(row.step);
    if (phase === "running") { if (live) running.push(row.step); continue; }
    finished.push(row.step);
    if (phase === "failed") failed += 1;
  }
  return { finished, failed, running };
}

/** The rules of THIS job only (D-20261209-008): the job's folder and engine. */
export function jobRules(rules: readonly CommandAllowRule[], context: { cwd: string | null; providerInstanceId: string } | undefined): CommandAllowRule[] {
  if (!context?.cwd) return [];
  return rules.filter((rule) => rule.cwd === context.cwd && rule.providerInstanceId === context.providerInstanceId);
}

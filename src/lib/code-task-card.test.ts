// The code task card's counters (#15, lot 4a, D-20261209-010): a call counts
// once it is finished; the one running is shown apart.
import { beforeAll, describe, expect, it } from "vitest";
import type { BotActivityStep } from "../../shared/bot-activity";
import { codingRows, stepMessages } from "@/lib/coding-chat";
import { loadLocale } from "@/lib/i18n";
import { codeTaskCountsOf, codeTaskCountsOfRows, codeTaskFoldedSummary, codeTaskSummary } from "@/lib/code-task-card";

const step = (id: string, name: string, input: unknown, ok?: boolean): BotActivityStep => ({ id, name, input: JSON.stringify(input), at: 1, ...(ok === undefined ? {} : { ok }) });

const STEPS: BotActivityStep[] = [
  step("a", "Grep", { pattern: "roundTax" }, true),
  step("b", "Edit", { file_path: "src/tax.ts", old_string: "a", new_string: "b" }, true),
  step("c", "Bash", { command: "pnpm test billing" }, true),
  step("d", "Read", { file_path: "src/tax.ts" }, true),
  step("e", "Bash", { command: "pnpm typecheck" }),
  step("f", "Bash", { command: "pnpm lint" }, false),
];

beforeAll(async () => { await loadLocale("en"); });

describe("code task counters", () => {
  it("counts finished calls by category and shows the running one apart", () => {
    expect(codeTaskCountsOf(STEPS, true)).toEqual({ commands: 2, edits: 1, reads: 1, searches: 1, running: 1, failed: 1 });
    expect(codeTaskSummary(codeTaskCountsOf(STEPS, true))).toBe("2 commands · 1 edit · 1 file read · 1 search · 1 running · 1 failed");
  });

  it("does not count a call left without a result once the task is over, and keeps a generic shell call a command", () => {
    expect(codeTaskCountsOf(STEPS, false).running).toBe(0);
    expect(codeTaskCountsOf(STEPS, false).commands).toBe(2);
    expect(codeTaskCountsOf([step("x", "Bash", { command: "rg roundTax src/" }, true)], false)).toMatchObject({ commands: 1, searches: 0 });
  });

  it("words the exact sentence of the decision and says nothing without a call", () => {
    const three = [step("a", "Bash", { command: "ls" }, true), step("b", "Bash", { command: "pwd" }, true), step("c", "Bash", { command: "whoami" }, true), step("d", "Bash", { command: "pnpm typecheck" })];
    expect(codeTaskSummary(codeTaskCountsOf(three, true))).toBe("3 commands · 1 running");
    expect(codeTaskSummary(codeTaskCountsOf([], true))).toBeUndefined();
  });

  it("counts the rows the body draws: consecutive reads are one line holding their files, and the folded line says when it holds the newest turn only", () => {
    const rows = codingRows(stepMessages([step("r1", "Read", { file_path: "a.ts" }, true), step("r2", "Read", { file_path: "b.ts" }, true), step("c", "Bash", { command: "ls" }, true)], "", ""));
    expect(codeTaskCountsOfRows(rows, false)).toMatchObject({ commands: 1, reads: 2 });
    expect(codeTaskFoldedSummary({ rows, steps: [] }, false)).toBe("1 command · 2 files read");
    const one = [step("c", "Bash", { command: "ls" }, true)];
    expect(codeTaskFoldedSummary({ steps: one, truncated: true }, false)).toBe("Latest turn: 1 command");
    expect(codeTaskFoldedSummary({ steps: one }, false)).toBe("1 command");
    expect(codeTaskFoldedSummary({ steps: [] }, false)).toBe("No command yet");
  });
});

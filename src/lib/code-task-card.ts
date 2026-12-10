// What the code task card says of a task's calls (#15, lot 4a,
// D-20261209-010, D-20261209-011). Counters are computed from the calls the
// activity entry already lists, never stored: a call counts once it is
// finished; the one still running is shown apart ("3 commands · 1 running").
import type { BotActivityStep } from "../../shared/bot-activity";
import type { Message } from "@/state/store";
import { stepKindOf, stepMessages, type CodingRow } from "@/lib/coding-chat";
import { t } from "@/lib/i18n";
import type { LocaleKey } from "@/locales";

export interface CodeTaskCounts {
  /** finished shell calls (and any call that is not a read, an edit or a search) */
  commands: number;
  edits: number;
  reads: number;
  /** a tool that searches files, identified by its name; a shell `rg` stays a command */
  searches: number;
  /** calls still running (only while the task is live) */
  running: number;
  failed: number;
}

const SEARCH_TOOL = /^(grep|glob|search|file_search|codebase_search|find_files|tool_search)$/i;

/** One call's category, or null for a call that is not counted (a tool discovery is another action). */
function categoryOf(tool: NonNullable<Message["tool"]>): "commands" | "edits" | "reads" | "searches" | null {
  const bare = tool.name.replace(/^mcp__.+?__/, "");
  if (/^tool_search$/i.test(bare)) return null;
  if (SEARCH_TOOL.test(bare)) return "searches";
  const kind = stepKindOf(tool);
  if (kind === "edit") return "edits";
  if (kind === "read") return "reads";
  if (kind === "command") return "commands";
  return null;
}

export function codeTaskCounts(messages: readonly Message[], live: boolean): CodeTaskCounts {
  const counts: CodeTaskCounts = { commands: 0, edits: 0, reads: 0, searches: 0, running: 0, failed: 0 };
  for (const message of messages) {
    const tool = message.tool;
    if (!tool || message.kind !== "activity") continue;
    const category = categoryOf(tool);
    if (!category) continue;
    if (tool.ok === undefined) {
      if (live) counts.running += 1;
      continue;
    }
    counts[category] += 1;
    if (tool.ok === false) counts.failed += 1;
  }
  return counts;
}

/** The counters of an activity entry's calls. */
export function codeTaskCountsOf(steps: readonly BotActivityStep[], live: boolean): CodeTaskCounts {
  return codeTaskCounts(stepMessages(steps, "", ""), live);
}

/** The counters of the rows the open body draws (one source: the summary and the list agree). A read line counts its files. */
export function codeTaskCountsOfRows(rows: readonly CodingRow[], live: boolean): CodeTaskCounts {
  const counts: CodeTaskCounts = { commands: 0, edits: 0, reads: 0, searches: 0, running: 0, failed: 0 };
  for (const row of rows) {
    if (row.kind === "line") continue;
    if (row.kind === "reads") {
      if (row.running) { if (live) counts.running += 1; } else counts.reads += row.paths.length;
      continue;
    }
    const step = row.step;
    const tool = step.kind === "tool" ? step.tool : undefined;
    const category = tool ? categoryOf(tool) : step.kind === "command" ? "commands" : step.kind === "edit" ? "edits" : step.kind === "read" ? "reads" : null;
    if (!category) continue;
    const ok = step.kind === "tool" ? step.tool.ok : "ok" in step ? step.ok : undefined;
    if (ok === undefined) {
      if (live) counts.running += 1;
      continue;
    }
    counts[category] += 1;
    if (ok === false) counts.failed += 1;
  }
  return counts;
}

/** The folded line: from the thread's rows once they are read, else from the calls the activity entry carries
 * (the newest turn's only; said so when older ones exist). Never empty: a task with no call yet says so. */
export function codeTaskFoldedSummary(source: { rows?: readonly CodingRow[]; steps: readonly BotActivityStep[]; truncated?: boolean }, live: boolean): string {
  if (source.rows) return codeTaskSummary(codeTaskCountsOfRows(source.rows, live)) ?? t("codeTask.summary.none");
  const summary = codeTaskSummary(codeTaskCountsOf(source.steps, live));
  if (!summary) return t("codeTask.summary.none");
  return source.truncated ? t("codeTask.summary.newest", { summary }) : summary;
}

/** "3 commands · 1 edit · 1 running": the counts that are not zero. Undefined when the task has no call yet. */
export function codeTaskSummary(counts: CodeTaskCounts): string | undefined {
  const count = (n: number, one: LocaleKey, many: LocaleKey) => (n > 0 ? t(n === 1 ? one : many, { count: n }) : undefined);
  const parts = [
    count(counts.commands, "codeTask.summary.commands.one", "codeTask.summary.commands.many"),
    count(counts.edits, "codeTask.summary.edits.one", "codeTask.summary.edits.many"),
    count(counts.reads, "codeTask.summary.reads.one", "codeTask.summary.reads.many"),
    count(counts.searches, "codeTask.summary.searches.one", "codeTask.summary.searches.many"),
    counts.running > 0 ? t("codeTask.summary.running", { count: counts.running }) : undefined,
    counts.failed > 0 ? t("codeTask.summary.failed", { count: counts.failed }) : undefined,
  ].filter((part): part is string => Boolean(part));
  return parts.length ? parts.join(" · ") : undefined;
}

/** The person's request (the task thread's first words) and the bot's answers, from the coding rows. */
export function codeTaskWords(rows: readonly CodingRow[]): { request?: Message; replies: Message[] } {
  let request: Message | undefined;
  const replies: Message[] = [];
  for (const row of rows) {
    if (row.kind !== "line") continue;
    if (row.message.role === "user") {
      request ??= row.message;
    } else {
      replies.push(row.message);
    }
  }
  return { request, replies };
}

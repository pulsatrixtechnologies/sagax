// Tool runs, in plain words, with the outcome.
//
// Nothing here is captured for its own sake. The per-thread runtime events
// (harness/bus.ts) already say what ran and whether it finished. The Journal
// reads them back through readToolRuns and names each tool with describeTool.
import { join } from "node:path";

import { isRuntimeEvent, readRecentLines } from "../threads/thread-events.ts";

import type { ActivityOutcome, ActivityRow } from "../../shared/activity.ts";

export type { ActivityOutcome, ActivityRow };

/** The agent's own built-in tools, phrased as what they did. */
const BUILTIN_LABELS: Record<string, string> = {
  Bash: "Ran a command",
  Read: "Read a file",
  Edit: "Edited a file",
  MultiEdit: "Edited files",
  Write: "Wrote a file",
  Glob: "Searched files",
  Grep: "Searched files",
  LS: "Listed a folder",
  WebSearch: "Searched the web",
  WebFetch: "Fetched a page",
  Skill: "Used a skill",
  Task: "Ran a subagent",
  Agent: "Ran a subagent",
  AskUserQuestion: "Asked you a question",
  TodoWrite: "Updated its task list",
  request_purchase: "Asked to pay",
  record_purchase: "Recorded a receipt",
  update_order_tracking: "Updated order tracking",
  fill_credential: "Filled a saved field",
};

/** "save_issue" → "Save issue", "TaskUpdate" → "Task update",
 * "CREATE_AN_ISSUE" → "Create an issue". */
function humanize(raw: string): string {
  const spaced = raw
    .replace(/_+/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  return spaced ? spaced[0].toUpperCase() + spaced.slice(1) : raw;
}

/** Turn a raw tool name into the app it touched and the action, in words. */
export function describeTool(name: string): { app: string | null; label: string } {
  const builtin = BUILTIN_LABELS[name];
  if (builtin) return { app: null, label: builtin };

  if (name.startsWith("mcp__")) {
    const [, server = "", ...rest] = name.split("__");
    const action = rest.join("__");
    if (server === "computer") return { app: "Computer", label: humanize(action) };
    if (server === "agents") return { app: "Team", label: humanize(action) };
    if (server.startsWith("claude_ai_")) {
      return { app: server.slice("claude_ai_".length).replace(/_/g, " "), label: humanize(action) };
    }
    return { app: humanize(server), label: humanize(action) };
  }

  return { app: null, label: humanize(name) };
}

/** Runtime events read per thread, newest first; the reader tail-walks. */
export const EVENTS_PER_THREAD = 2_000;

function describeRow(base: Omit<ActivityRow, "app" | "label">): ActivityRow {
  const { app, label } = describeTool(base.tool);
  return { ...base, app, label };
}

/** Only a tool's start and end are opened when the log is sealed at rest;
 * every other line counts by its clear type (server/encryption/content-at-rest.ts). */
export const toolLinesOnly = (projection: Record<string, unknown>): boolean =>
  projection.itemType !== "tool" || (projection.type !== "item.started" && projection.type !== "item.completed");

/** One tool run, however many times its start is written. */
export const toolRunKey = (event: { turnId?: string; itemId?: string; eventId: string }): string => JSON.stringify([event.turnId ?? "", event.itemId ?? event.eventId]);

export function readToolRuns(eventsDir: string, threadId: string): ActivityRow[] {
  const { lines } = readRecentLines(join(eventsDir, `${threadId}.ndjson`), EVENTS_PER_THREAD, isRuntimeEvent, toolLinesOnly);
  const runs = new Map<string, ActivityRow>();
  for (const event of lines) {
    if (event.type === "item.started" && event.itemType === "tool") {
      const key = toolRunKey(event);
      runs.set(
        key,
        describeRow({
          at: event.createdAt,
          threadId,
          ...(event.turnId ? { turnId: event.turnId } : {}),
          ...(event.files?.length ? { files: event.files } : {}),
          tool: event.title ?? "unknown",
          outcome: "running",
        }),
      );
    } else if (event.type === "item.completed" && event.itemType === "tool" && event.itemId) {
      const run = runs.get(JSON.stringify([event.turnId ?? "", event.itemId]));
      if (run) run.outcome = event.ok ? "ran" : "failed";
    }
  }
  return [...runs.values()];
}

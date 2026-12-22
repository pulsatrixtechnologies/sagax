// Tool runs read back from a thread's runtime events, and the words describeTool
// gives each tool. The Journal uses both.
import { appendFileSync, mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { describeTool, readToolRuns, type ActivityRow } from "./activity.ts";
import { removeTempDir } from "../testing/cleanup.ts";

describe("describeTool", () => {
  it("names the built-in agent tools as actions", () => {
    expect(describeTool("Bash")).toEqual({ app: null, label: "Ran a command" });
    expect(describeTool("Read")).toEqual({ app: null, label: "Read a file" });
    expect(describeTool("Edit")).toEqual({ app: null, label: "Edited a file" });
    expect(describeTool("Write")).toEqual({ app: null, label: "Wrote a file" });
    expect(describeTool("WebSearch")).toEqual({ app: null, label: "Searched the web" });
  });

  it("splits an MCP connector tool into the app and the action", () => {
    expect(describeTool("mcp__claude_ai_Gmail__search_threads")).toEqual({ app: "Gmail", label: "Search threads" });
    expect(describeTool("mcp__claude_ai_Linear__save_issue")).toEqual({ app: "Linear", label: "Save issue" });
    expect(describeTool("mcp__claude_ai_Google_Calendar__list_events")).toEqual({ app: "Google Calendar", label: "List events" });
  });

  it("treats the bot's computer and its teammates as apps too", () => {
    expect(describeTool("mcp__computer__click")).toEqual({ app: "Computer", label: "Click" });
    expect(describeTool("mcp__agents__delegate_bot")).toEqual({ app: "Team", label: "Delegate bot" });
  });

  it("falls back to spacing out an unknown name rather than showing it raw", () => {
    expect(describeTool("TaskUpdate")).toEqual({ app: null, label: "Task update" });
    expect(describeTool("replace_file_content")).toEqual({ app: null, label: "Replace file content" });
  });
});

describe("readToolRuns", () => {
  let eventsDir: string;
  let dataDir: string;

  beforeEach(() => {
    dataDir = mkdtempSync(join(tmpdir(), "activity-runs-"));
    eventsDir = join(dataDir, "events");
    mkdirSync(eventsDir);
  });

  afterEach(async () => {
    await removeTempDir(dataDir);
  });

  let eventSeq = 0;
  const event = (threadId: string, createdAt: string, body: Record<string, unknown>) => {
    const full = {
      eventId: `e${++eventSeq}`,
      provider: "claude",
      threadId,
      createdAt,
      turnId: "turn-1",
      ...body,
    };
    appendFileSync(join(eventsDir, `${threadId}.ndjson`), JSON.stringify(full) + "\n");
  };

  const toolRun = (threadId: string, itemId: string, tool: string, startedAt: string, ok: boolean | null) => {
    event(threadId, startedAt, { type: "item.started", itemType: "tool", itemId, title: tool });
    if (ok !== null) {
      const done = new Date(new Date(startedAt).getTime() + 1500).toISOString();
      event(threadId, done, { type: "item.completed", itemType: "tool", itemId, ok });
    }
  };

  const read = (threadId = "t1"): ActivityRow[] => readToolRuns(eventsDir, threadId);

  it("turns a finished tool item into one row that says it ran", () => {
    toolRun("t1", "i1", "Read", "2026-09-07T09:00:00.000Z", true);
    expect(read()).toEqual([
      expect.objectContaining({ at: "2026-09-07T09:00:00.000Z", threadId: "t1", tool: "Read", label: "Read a file", outcome: "ran" }),
    ]);
  });

  it("keeps the files a tool wrote on its row, so a click can open one", () => {
    event("t1", "2026-09-07T09:00:00.000Z", { type: "item.started", itemType: "tool", itemId: "i1", title: "Write", files: ["~/Desktop/notes.md"] });
    event("t1", "2026-09-07T09:00:01.000Z", { type: "item.completed", itemType: "tool", itemId: "i1", ok: true });
    expect(read()).toEqual([
      expect.objectContaining({ tool: "Write", outcome: "ran", files: ["~/Desktop/notes.md"] }),
    ]);
  });

  it("marks a tool that finished badly as failed, and one still going as running", () => {
    toolRun("t1", "i1", "Bash", "2026-09-07T09:00:00.000Z", false);
    toolRun("t1", "i2", "WebSearch", "2026-09-07T09:01:00.000Z", null);
    expect(read().map((row) => [row.tool, row.outcome])).toEqual([
      ["Bash", "failed"],
      ["WebSearch", "running"],
    ]);
  });

  it("keeps reused provider item IDs separate across turns, including legacy no-turn events", () => {
    for (const [turnId, tool, ok, minute] of [["turn-one", "Read", true, "00"], ["turn-two", "Bash", false, "01"], [undefined, "Edit", true, "02"]] as const) {
      event("t1", `2026-09-07T09:${minute}:00.000Z`, { type: "item.started", itemType: "tool", itemId: "item_0", turnId, title: tool });
      event("t1", `2026-09-07T09:${minute}:01.000Z`, { type: "item.completed", itemType: "tool", itemId: "item_0", turnId, ok });
    }
    expect(read().map(row => [row.tool, row.turnId, row.outcome])).toEqual([
      ["Read", "turn-one", "ran"], ["Bash", "turn-two", "failed"], ["Edit", undefined, "ran"],
    ]);
  });

  it("reads only the thread it was asked about", () => {
    toolRun("t2", "i1", "Read", "2026-09-07T09:00:00.000Z", true);
    toolRun("t1", "i2", "Edit", "2026-09-07T09:01:00.000Z", true);
    expect(read().map((row) => row.tool)).toEqual(["Edit"]);
  });

  it("is empty, not an error, when no log exists yet", () => {
    expect(read()).toEqual([]);
  });
});

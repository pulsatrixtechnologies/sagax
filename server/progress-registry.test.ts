import { describe, expect, it } from "vitest";

import { applyProgressUpdate, progressPrompt, progressSummaryLine, remindProgressAfterCompaction, type ProgressRecord } from "./progress-registry.ts";
import { createProgressInternalRoutes } from "./routes/progress-internal.ts";
import { PROGRESS_TOOL_DEFINITIONS } from "./drivers/agents-progress-tools.ts";
import { availableTools, type CatalogProfile } from "./drivers/agents-catalog.ts";

const record = (): ProgressRecord => ({
  goal: "Ship the report",
  steps: [
    { text: "Pull the numbers", status: "done" },
    { text: "Draft the summary", status: "pending" },
  ],
  facts: ["The export takes two minutes"],
  next: "Draft the summary",
  updatedAt: 1,
});

describe("applyProgressUpdate", () => {
  it("creates a registry and replaces fields on later writes", () => {
    const first = applyProgressUpdate(undefined, { goal: "Ship the report", next: "Pull the numbers" }, 100);
    expect(first.ok).toBe(true);
    expect(first.ok && first.record?.goal).toBe("Ship the report");
    const second = applyProgressUpdate(first.ok ? first.record : undefined, {
      steps: [{ text: "Pull the numbers", status: "done" }, { text: "Draft the summary", status: "pending" }],
      next: "Draft the summary",
    }, 200);
    expect(second.ok).toBe(true);
    expect(second.ok && second.record?.steps).toHaveLength(2);
    expect(second.ok && second.record?.goal).toBe("Ship the report");
    expect(second.ok && second.record?.updatedAt).toBe(200);
  });

  it("adds facts once and removes them by exact text", () => {
    const withFact = applyProgressUpdate(undefined, { fact: "The export takes two minutes" }, 1);
    const twice = applyProgressUpdate(withFact.ok ? withFact.record : undefined, { fact: "The export takes two minutes" }, 2);
    expect(twice.ok && twice.record?.facts).toEqual(["The export takes two minutes"]);
    const without = applyProgressUpdate(twice.ok ? twice.record : undefined, { unfact: "The export takes two minutes" }, 3);
    expect(without.ok).toBe(true);
    expect(without.ok && without.record).toBeUndefined();
    const missing = applyProgressUpdate(undefined, { unfact: "nope" }, 4);
    expect(missing.ok).toBe(false);
  });

  it("refuses what the tool schema bounds", () => {
    for (const input of [
      { goal: "" },
      { goal: "x".repeat(501) },
      { next: "  " },
      { fact: "f".repeat(241) },
      { steps: [{ text: "ok", status: "maybe" }] },
      { steps: Array.from({ length: 31 }, () => ({ text: "s", status: "pending" })) },
    ]) {
      const out = applyProgressUpdate(undefined, input);
      expect(out.ok).toBe(false);
    }
  });

  it("clear removes the registry", () => {
    const out = applyProgressUpdate(record(), { clear: true }, 9);
    expect(out.ok && out.record).toBeUndefined();
  });
});

describe("prompt and compaction copy", () => {
  it("renders the registry for the volatile prompt section", () => {
    const text = progressPrompt(record());
    expect(text).toContain("Objective: Ship the report");
    expect(text).toContain("- [done] Pull the numbers");
    expect(text).toContain("- [pending] Draft the summary");
    expect(text).toContain("- The export takes two minutes");
    expect(text).toContain("Next: Draft the summary");
    expect(progressPrompt(undefined)).toBe("");
  });

  it("copies one line into a compaction summary, once", () => {
    const summary = "Earlier turns about the report.";
    const withLine = remindProgressAfterCompaction(summary, record());
    expect(withLine).toBe(`${summary}\n\n${progressSummaryLine(record())}`);
    expect(remindProgressAfterCompaction(withLine, record())).toBe(withLine);
    expect(remindProgressAfterCompaction(summary, undefined)).toBe(summary);
  });
});

describe("progress_update tool and its route", () => {
  const profile: CatalogProfile = {
    externalRuntime: false, coordinating: false, room: true, ownThreadCreation: false, chief: false, botId: "b1",
    skillAuthoring: false, sharedComputers: false, voiceNotes: false, cloudHome: false,
  };

  it("is listed for a turn, so every engine reaches it", () => {
    const names = availableTools(profile).map((tool) => tool.name);
    expect(names).toContain("progress_update");
    expect(PROGRESS_TOOL_DEFINITIONS).toHaveLength(1);
  });

  it("read, write and clear through the route answer with the registry", async () => {
    let stored: ProgressRecord | undefined;
    const route = createProgressInternalRoutes({
      read: () => stored,
      write: (_botId, _threadId, next) => { stored = next; return true; },
    });
    const call = async (body: Record<string, unknown>) => {
      let out: { status: number; body: Record<string, unknown> } | undefined;
      const res = { headersSent: false, writableEnded: false };
      await route({
        res: res as never, path: "/api/internal/progress", method: "POST",
        json: ((_res: unknown, status: number, payload: unknown) => { out = { status, body: payload as Record<string, unknown> }; }) as never,
        capability: { botId: "b1", threadId: "t1", generation: "g1" },
        readBody: async () => body,
      });
      expect(out).not.toBeUndefined();
      return out!;
    };
    const empty = await call({ action: "read" });
    expect(empty.status).toBe(200);
    const wrote = await call({ action: "write", goal: "Ship the report", steps: [{ text: "Draft the summary", status: "pending" }], next: "Draft the summary" });
    expect(wrote.status).toBe(200);
    expect(String(wrote.body.text)).toContain("Objective: Ship the report");
    const read = await call({ action: "read" });
    expect(String(read.body.text)).toContain("Next: Draft the summary");
    const bad = await call({ action: "write", goal: 42 });
    expect(bad.status).toBe(400);
    const cleared = await call({ action: "clear" });
    expect(String(cleared.body.text)).toContain("cleared");
  });
});
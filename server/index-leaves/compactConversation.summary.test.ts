// After a long pause the summary uses the model chosen for summaries.
// An explicit choice on the bot wins, and the existing line says the switch once.
import { describe, expect, it, vi } from "vitest";

import { createCompactConversation } from "./compactConversation.ts";

function messages() {
  return Array.from({ length: 8 }, (_, i) => ({ id: `m${i}`, role: i % 2 ? "bot" : "user", text: `Demo note ${i} is still open.` }));
}

function hostFor(options: { idle: boolean; summary: { instanceId: string; model: string } | null; explicit: boolean }) {
  const writes: Array<{ summary: string }> = [];
  const calls: Array<{ model?: string }> = [];
  const logs: string[] = [];
  const info = vi.spyOn(console, "info").mockImplementation((line) => { logs.push(String(line)); });
  const host = {
    cfg: {},
    // Idle drafts must participate in the same stop and generation checks as ordinary folds.
    compactionControllers: new Map<string, { controller: AbortController }>(),
    directTurnClaimIsCurrent: () => true,
    DirectTurnSetupCancelled: Error,
    CONTEXT_SUMMARIES_KEPT: 8,
    sagaxCompactionOn: () => true,
    summaryModelFor: () => options.summary,
    sideJobs: {
      text: () => ({
        generateText: async (_prompt: string, call?: { model?: string }) => {
          calls.push({ model: call?.model });
          return "Nimbus wrote the idle summary.";
        },
      }),
    },
    store: {
      taskByThread: () => ({ threadId: "t1", contextSummaries: [] }),
      activePath: () => messages(),
      patchTask: (_bot: string, _thread: string, patch: { contextSummaries?: Array<{ summary: string }> }) => {
        const summary = patch.contextSummaries?.at(-1)?.summary;
        if (summary) writes.push({ summary });
      },
    },
    directContext: (_bot: unknown, _threadId: string, read: ReturnType<typeof messages>) =>
      read.map((message) => ({ id: message.id, role: message.role === "user" ? "user" : "assistant", text: message.text, keep: false })),
    latestCompaction: () => undefined,
    staleEngineSession: () => (options.idle ? "idle" : "large"),
  };
  return { host, writes, calls, logs, info };
}

describe("idle summary switch", () => {
  it("uses the summary model after a long pause, and an explicit bot choice wins without a second line", async () => {
    const summary = { instanceId: "desk", model: "nimbus-local" };
    const chosen = hostFor({ idle: true, summary, explicit: false });
    const compact = createCompactConversation(() => chosen.host);
    await compact({
      bot: { id: "b1", modelSelection: { instanceId: "cloud", model: "demo-chat", auto: true }, finishUntil: null },
      threadId: "t1", generation: "g1", model: "demo-chat",
      instance: { instanceId: "cloud", driverKind: "demo", models: undefined },
      excludedIds: new Set<string>(), manual: false,
    });
    expect(chosen.writes[0]?.summary).toContain("Nimbus wrote the idle summary.");
    expect(chosen.logs).toHaveLength(1);
    expect(chosen.logs[0]).toContain("thread quiet for hours");
    expect(chosen.logs[0]).toContain("After a long pause, the summary uses the model chosen for summaries.");
    expect(chosen.logs[0]?.split("After a long pause").length).toBe(2);

    const pinned = hostFor({ idle: true, summary, explicit: true });
    await createCompactConversation(() => pinned.host)({
      bot: { id: "b1", modelSelection: { instanceId: "cloud", model: "demo-chat" }, finishUntil: null },
      threadId: "t1", generation: "g1", model: "demo-chat",
      instance: { instanceId: "cloud", driverKind: "demo", models: undefined },
      excludedIds: new Set<string>(), manual: false,
    });
    expect(pinned.calls).toEqual([]);
    expect(pinned.writes[0]?.summary ?? "").not.toContain("Nimbus wrote the idle summary.");
    expect(pinned.logs[0]).not.toContain("After a long pause");
    chosen.info.mockRestore();
    pinned.info.mockRestore();
  });
});

describe("idle drafts in flight", () => {
  const input = {
    bot: { id: "b1", modelSelection: { auto: true } }, threadId: "t1", generation: "g1",
    instance: { instanceId: "cloud" }, model: "demo-chat", excludedIds: new Set<string>(), manual: false,
  };
  const setup = () => hostFor({ idle: true, summary: { instanceId: "desk", model: "demo" }, explicit: false });

  it("saves historical excerpts when the writer times out without cancelling the turn", async () => {
    const { host, writes, info } = setup();
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    const timer = vi.spyOn(AbortSignal, "timeout").mockImplementation(() => timeout(5));
    host.sideJobs.text = () => ({ generateText: () => new Promise<string>(() => {}) });
    try {
      await createCompactConversation(() => host)(input);
      expect(writes).toHaveLength(1);
      expect(writes[0]?.summary).toContain("Historical excerpts");
      expect(host.compactionControllers.size).toBe(0);
    } finally { timer.mockRestore(); info.mockRestore(); }
  });

  it.each(["stop", "replacement", "edit"])("discards a late draft after %s", async (change) => {
    const { host, writes, info } = setup();
    host.sideJobs.text = () => ({ generateText: async () => {
      if (change === "stop") host.compactionControllers.get("t1")?.controller.abort();
      if (change === "replacement") host.directTurnClaimIsCurrent = () => false;
      if (change === "edit") host.store.activePath = () => messages().slice(1);
      return "Late draft";
    } });
    try {
      const pending = createCompactConversation(() => host)(input);
      if (change === "edit") await pending;
      else await expect(pending).rejects.toThrow(change === "stop" ? /abort/i : /stopped/);
      expect(writes).toEqual([]);
      expect(host.compactionControllers.size).toBe(0);
    } finally { info.mockRestore(); }
  });
});

import { describe, expect, it } from "vitest";

import { createAgentApiHost } from "./host.ts";

// The factory reads every singleton through deps (server/host/README rule 1).
// A stub store records what the moved bodies write; everything else is a
// callable no-op, so the factory builds the way it builds at boot.
function makeHost(overrides: Record<string, unknown> = {}) {
  const patched: Array<{ threadId: string; messageId: string; patch: unknown }> = [];
  const store = {
    bot: (botId: string) => (botId === "b1" ? { id: "b1", ownerUserId: "pr_bob", name: "Orion" } : undefined),
    messagesFor: () => [{ id: "m1", role: "user" }],
    patchMessage: (threadId: string, messageId: string, patch: unknown) => { patched.push({ threadId, messageId, patch }); },
    tasks: () => [],
    taskByThread: () => undefined,
    bots: [],
  };
  const deps = new Proxy({
    store,
    routines: () => null,
    perspicaxDirectory: () => null,
    effectiveBotOwner: (bot: { ownerUserId?: string }) => bot.ownerUserId ?? "",
    botSettings: { person: () => ({ timeZone: "America/Montreal" }), server: () => ({ timeZone: null }) },
    routineTimeZone: () => null,
    agentApiSecret: () => "s".repeat(40),
    ...overrides,
  }, {
    get(target, prop, receiver) {
      if (prop in target) return Reflect.get(target, prop, receiver);
      return () => undefined;
    },
  }) as unknown as Parameters<typeof createAgentApiHost>[0];
  return { host: createAgentApiHost(deps), patched };
}

describe("createAgentApiHost", () => {
  it("returns the agent API, the member API wiring and the purge, as they leave index.ts", () => {
    const { host } = makeHost();
    expect(typeof host.agentApi.call).toBe("function");
    expect(typeof host.orgMember).toBe("function");
    expect(typeof host.purgeSendPromptReceipts).toBe("function");
    for (const name of ["agentOwnerPrincipal", "agentCardGuard", "readerTimeZone", "agentsReachedBy", "agentUnifiedThread", "agentConversationsOf", "agentUnifiedThreadForBot", "markAiClientLine", "agentApiForMember"] as const) {
      expect(host[name]).toBeDefined();
    }
  });

  it("agentOwnerPrincipal reads the bot through deps.store", () => {
    const { host } = makeHost();
    expect(host.agentOwnerPrincipal("b1")).toBe("pr_bob");
    expect(host.agentOwnerPrincipal("b2")).toBeNull();
  });

  it("readerTimeZone takes the person's zone from deps.botSettings, else the server's", () => {
    const { host } = makeHost();
    expect(host.readerTimeZone("pr_12345678-1234-1234-1234-123456789abc")).toBe("America/Montreal");
    const { host: serverZone } = makeHost({ routineTimeZone: () => "Europe/Paris" });
    expect(serverZone.readerTimeZone(null)).toBe("Europe/Paris");
  });

  it("markAiClientLine stamps the stored line through deps.store", () => {
    const { host, patched } = makeHost();
    host.markAiClientLine("t1", "m1");
    expect(patched).toEqual([{ threadId: "t1", messageId: "m1", patch: { aiClient: true } }]);
  });
});
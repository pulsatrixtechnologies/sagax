import { describe, expect, it, vi } from "vitest";

import { createAgentApiHost } from "./host.ts";

const captured = vi.hoisted(() => ({ deps: undefined as { profile(caller: unknown, agentId: string): Promise<{ speech?: unknown }> } | undefined }));
vi.mock("../agent-api.ts", async (original) => ({
  ...(await original<typeof import("../agent-api.ts")>()),
  createAgentApi: (deps: NonNullable<typeof captured.deps>) => { captured.deps = deps; return { call: () => undefined }; },
}));

describe("get_agent speech (#9673)", () => {
  it("is the voice the caller hears from a bot shared with them", async () => {
    const preferences: Record<string, unknown> = { pr_ada: { voice: "rex" }, pr_owner: { voice: "eve" } };
    const deps = new Proxy({
      store: { bot: () => ({ id: "b1", ownerUserId: "pr_owner", name: "Orion" }), tasks: () => [], bots: [] },
      IDENTITY: { kind: "solo" },
      effectiveBotOwner: () => "pr_owner",
      adminPerson: () => ({ name: "Owner" }),
      voiceModeDeps: { organization: true, preference: (speaker: { principalId: string }) => preferences[speaker.principalId] },
      voiceModeRoutes: { autoSpeakingProvider: async () => "xai" },
      voiceSpeakerOf: (principalId: string) => ({ principalId }),
    }, {
      get: (target, prop, receiver) => (prop in target ? Reflect.get(target, prop, receiver) : () => undefined),
    }) as unknown as Parameters<typeof createAgentApiHost>[0];
    createAgentApiHost(deps);
    const profile = await captured.deps!.profile({ kind: "person", id: "pr_ada", admin: true }, "b1");
    expect(profile.speech).toMatchObject({ voice: "eve" });
  });
});

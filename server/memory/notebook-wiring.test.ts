import { it, expect, vi } from "vitest";
import { registerTurnRecords } from "../person-memory/turn-records.ts";
import { notebook, wireNotebook } from "./notebook-wiring.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import { PLUGIN_CATALOG } from "../../shared/plugin-catalog.ts";

it("uses a solo operator's catalog connection only on a personal server", async () => {
  const url = PLUGIN_CATALOG.find(item => item.id === "hindsight")!.url;
  const host = {
    IDENTITY: { kind: "solo" },
    store: { bot: (id: string) => ({ id }) },
    actorPrincipalId: () => "a",
    effectiveBotOwner: (bot: { id: string }) => bot.id,
    localPrincipalId: () => "a",
    personSettings: { get: () => ({}) },
    personConnections: { servers: () => ({}) },
    remoteMcpServers: vi.fn(() => ({ Journal: { url, type: "http", enabled: true, headers: {} } })),
    managedPolicy: { filterMcp: (servers: unknown) => servers },
    mcpOAuth: { status: () => ({ auth: "connected" }) },
  };
  const source = wireNotebook(() => host);
  const auth = {} as RequestAuth;
  expect(source(auth, "b", true)).toBeNull();
  expect(await source(auth, "a")).toMatchObject({ name: "Journal", external: false });
  host.IDENTITY.kind = "perspicax";
  expect(await source(auth, "a")).toMatchObject({ name: null });
  expect(host.remoteMcpServers).toHaveBeenCalledOnce();
});

it("does not open the owner's notebook for another speaker using the same bot", async () => {
  const get = vi.fn(() => ({}));
  const host = {
    IDENTITY: { kind: "perspicax" },
    store: { bot: () => ({ id: "shared" }), groupByThread: () => null, isConfidentialThread: () => false },
    turnSpeakers: new Map([["conversation", { principalId: "b" }]]),
    orgSpeakerPrincipal: () => "b",
    effectiveBotOwner: () => "a",
    personSettings: { get },
  };
  registerTurnRecords(() => ({} as never));
  try {
    wireNotebook(() => host);
    expect(await notebook?.recall("shared", "conversation", "Which atlas?")).toBeNull();
    expect(get).not.toHaveBeenCalled();
  } finally {
    registerTurnRecords(() => null);
  }
});

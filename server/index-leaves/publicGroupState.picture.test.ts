// The group frame always names the group's picture (M-20261207-033, #6664):
// null once it is taken off, so every client, which merges group frames into
// what it holds, drops the old one.
import { describe, expect, it } from "vitest";

import { createPublicGroupState } from "./publicGroupState.ts";

function project(record: Record<string, unknown>) {
  const host: Record<string, unknown> = {
    groupUsageReader: { forThread: () => null },
    coordinator: { active: () => [] },
    ENDED: new Set<string>(),
    store: { groupTasks: () => [] },
    groupThreadIsWorking: () => false,
    groupSpeakers: new Map(),
    IDENTITY: { kind: "local" },
    roomMemberContexts: { forThread: () => null },
    groupIsWorking: () => false,
    groupMemberProfiles: () => [],
    memberEngineId: (id: string) => `engine-${id}`,
    groupMemberImageSupport: (
      group: { memberIds: readonly string[] },
      engineOf: (id: string) => string | undefined,
      imagesOf: (id: string) => boolean,
    ) => Object.fromEntries(group.memberIds.map((id) => [id, imagesOf(engineOf(id) ?? "")])),
    engineOpensImages: (id: string) => id.startsWith("engine-"),
  };
  const publicGroupState = createPublicGroupState(() => host) as (group: Record<string, unknown>) => Record<string, unknown>;
  return publicGroupState({ id: "crew", threadId: "t-crew", name: "Crew", memberIds: [], ...record });
}

describe("publicGroupState: the group's picture", () => {
  it("carries the stored image", () => {
    expect(project({ avatarUrl: "/api/attachments/crew-photo.png" }).avatarUrl).toBe("/api/attachments/crew-photo.png");
  });

  it("says null when the group has none, so a removal reaches every client", () => {
    const wire = project({});
    expect(Object.hasOwn(wire, "avatarUrl")).toBe(true);
    expect(wire.avatarUrl).toBeNull();
  });

  // #7048: a person who does not own a member sees it through its public
  // profile, which names no engine, yet the composer must be able to judge
  // whether the bot that answers her paste can open a picture. The server
  // computes that per member from the engine it runs on and sends only the
  // boolean: never the owner's engine id, which names a private instance.
  it("sends a per-member boolean for whether the engine opens pictures, and no engine id (#7048)", () => {
    const wire = project({ memberIds: ["scout"] });
    expect(wire.memberImageSupport).toEqual({ scout: true });
    // the private instance identifier stays off the wire
    expect(Object.hasOwn(wire, "memberEngines")).toBe(false);
  });

  // #7048: a member whose engine cannot open pictures gets false, so the
  // composer refuses her paste with the same reason the + menu and a drop give.
  it("sends false for a member whose engine cannot open pictures (#7048)", () => {
    const host: Record<string, unknown> = {
      groupUsageReader: { forThread: () => null },
      coordinator: { active: () => [] },
      ENDED: new Set<string>(),
      store: { groupTasks: () => [] },
      groupThreadIsWorking: () => false,
      groupSpeakers: new Map(),
      IDENTITY: { kind: "local" },
      roomMemberContexts: { forThread: () => null },
      groupIsWorking: () => false,
      groupMemberProfiles: () => [],
      memberEngineId: (id: string) => `engine-${id}`,
      groupMemberImageSupport: (
        group: { memberIds: readonly string[] },
        engineOf: (id: string) => string | undefined,
        imagesOf: (id: string) => boolean,
      ) => Object.fromEntries(group.memberIds.map((id) => [id, imagesOf(engineOf(id) ?? "")])),
      engineOpensImages: (id: string) => id === "engine-other",
    };
    const publicGroupState = createPublicGroupState(() => host) as (group: Record<string, unknown>) => Record<string, unknown>;
    const wire = publicGroupState({ id: "crew", threadId: "t-crew", name: "Crew", memberIds: ["scout"] });
    expect(wire.memberImageSupport).toEqual({ scout: false });
  });
});

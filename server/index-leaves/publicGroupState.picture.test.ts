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
    groupMemberEngines: (group: { memberIds: readonly string[] }) =>
      Object.fromEntries(group.memberIds.map((id) => [id, `engine-${id}`])),
    groupMemberImageSupport: (
      group: { memberIds: readonly string[] },
      engines: Record<string, string>,
      imagesOf: (id: string) => boolean,
    ) => Object.fromEntries(group.memberIds.map((id) => [id, imagesOf(engines[id])])),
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
  // whether the bot that answers her paste can open a picture. The room
  // announces which engine each member runs on; only that id, never a
  // setting of the member.
  it("names the engine each member runs on, by bot id (#7048)", () => {
    const wire = project({ memberIds: ["scout"] });
    expect(wire.memberEngines).toEqual({ scout: "engine-scout" });
  });

  // #7048: the server computes whether each member's engine opens pictures.
  // A member whose engine opens them gets true; one whose engine does not gets false.
  it("sends a per-member boolean for whether the engine opens pictures (#7048)", () => {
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
      groupMemberEngines: (group: { memberIds: readonly string[] }) =>
        Object.fromEntries(group.memberIds.map((id) => [id, `engine-${id}`])),
      groupMemberImageSupport: (
        group: { memberIds: readonly string[] },
        engines: Record<string, string>,
        imagesOf: (id: string) => boolean,
      ) => Object.fromEntries(group.memberIds.map((id) => [id, imagesOf(engines[id])])),
      engineOpensImages: (id: string) => id === "engine-scout",
    };
    const publicGroupState = createPublicGroupState(() => host) as (group: Record<string, unknown>) => Record<string, unknown>;
    const wire = publicGroupState({ id: "crew", threadId: "t-crew", name: "Crew", memberIds: ["scout"] });
    expect(wire.memberImageSupport).toEqual({ scout: true });
  });
});

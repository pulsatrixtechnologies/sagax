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
});

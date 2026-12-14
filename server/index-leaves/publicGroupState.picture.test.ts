// The group frame always names the group's picture (M-20261207-033, #6664):
// null once it is taken off, so every client, which merges group frames into
// what it holds, drops the old one.
import { describe, expect, it } from "vitest";

import { createAutoPickForTurn } from "./autoPickForTurn.ts";
import { createPublicGroupState } from "./publicGroupState.ts";

function project(record: Record<string, unknown>) {
  const host: Record<string, unknown> = {
    groupUsageReader: { forThread: () => null },
    coordinator: { active: () => [] },
    ENDED: new Set<string>(),
    store: {
      groupTasks: () => [],
      bot: (id: string) => id === "unassigned" ? {} : { modelSelection: { instanceId: `engine-${id}` } },
    },
    registry: {
      get: (id: string) => ({ adapter: { capabilities: { images: id === "engine-scout" } } }),
    },
    groupThreadIsWorking: () => false,
    groupSpeakers: new Map(),
    IDENTITY: { kind: "local" },
    roomMemberContexts: { forThread: () => null },
    groupIsWorking: () => false,
    groupMemberProfiles: () => [],
  };
  // The room's answer per member is asked through the host's one entry for
  // the picture answers (autoPickForTurn.pictures), as on the server. The
  // host above is unchanged: the same registry and the same bots are read.
  host.autoPickForTurn = createAutoPickForTurn(() => host);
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
    const wire = project({ memberIds: ["other"] });
    expect(wire.memberImageSupport).toEqual({ other: false });
  });

  it("omits members without an engine (#7048)", () => {
    expect(project({ memberIds: ["unassigned"] }).memberImageSupport).toEqual({});
  });
});

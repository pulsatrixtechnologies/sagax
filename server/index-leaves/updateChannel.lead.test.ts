// #5898: PATCH /api/groups/:id and the room's recorded lead, through
// updateChannel. An explicit null clears it, a lead must be a member, the
// routing names it, and everyone or mentions drops a lead who left.
import { describe, expect, it, vi } from "vitest";

import { createUpdateChannel } from "./updateChannel.ts";

function world(group: Record<string, unknown> = {}) {
  const record: Record<string, unknown> = {
    id: "crew", threadId: "t-crew", name: "Crew", memberIds: ["osprey", "wren"], humanIds: ["pr_ada"], bulletin: "",
    defaultResponder: { kind: "member", botId: "osprey" }, leadBotId: "osprey", ...group,
  };
  const patchGroup = vi.fn((_id: string, patch: Record<string, unknown>) => Object.assign(record, patch));
  const host: Record<string, unknown> = {
    store: { group: (id: string) => (id === "crew" ? record : undefined), patchGroup },
    phoneSecretSubmissions: { hasGroup: () => false },
    channelTaskBlocked: () => false,
    channelTurnOpen: () => false,
    failTurnIfMemberLeft: () => undefined,
    audienceChanged: () => undefined,
    checkedGroupResponder: (value: unknown) => value,
  };
  const update = createUpdateChannel(() => host) as (groupId: string, body: unknown) => Record<string, unknown>;
  return { record, patchGroup, update };
}

describe("updateChannel: the room's recorded lead", () => {
  it("clears the record with an explicit null", () => {
    const w = world();
    w.update("crew", { leadBotId: null });
    // Strict: a patch without the key would leave the record alone.
    expect(w.patchGroup.mock.calls[0]?.[1]).toStrictEqual({ leadBotId: undefined });
  });

  it("records a member as the lead and refuses a bot that is not in the room", () => {
    const w = world();
    w.update("crew", { leadBotId: "wren" });
    expect(w.patchGroup).toHaveBeenCalledWith("crew", { leadBotId: "wren" });
    expect(() => w.update("crew", { leadBotId: "sparrow" })).toThrow(expect.objectContaining({ status: 400 }));
  });

  it("names the lead from the routing", () => {
    const w = world();
    w.update("crew", { defaultResponder: { kind: "member", botId: "wren" } });
    expect(w.patchGroup).toHaveBeenLastCalledWith("crew", { defaultResponder: { kind: "member", botId: "wren" }, leadBotId: "wren" });
    w.update("crew", { defaultResponder: { kind: "auto", fallbackBotId: "osprey" } });
    expect(w.patchGroup).toHaveBeenLastCalledWith("crew", { defaultResponder: { kind: "auto", fallbackBotId: "osprey" }, leadBotId: "osprey" });
  });

  it("drops a lead who left when the room is set to everyone, and keeps one still in it", () => {
    const gone = world({ memberIds: ["wren"], defaultResponder: { kind: "member", botId: "wren" }, leadBotId: "osprey" });
    gone.update("crew", { defaultResponder: { kind: "everyone" } });
    expect(gone.patchGroup.mock.calls[0]?.[1]).toStrictEqual({ defaultResponder: { kind: "everyone" }, leadBotId: undefined });
    const here = world();
    here.update("crew", { defaultResponder: { kind: "mentions" } });
    expect(here.patchGroup.mock.calls[0]?.[1]).toStrictEqual({ defaultResponder: { kind: "mentions" } });
  });
});

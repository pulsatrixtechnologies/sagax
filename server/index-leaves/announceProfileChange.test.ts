// #7048: a room's picture of one of its members, the engine it runs on
// included, decides whether that bot opens a picture for someone who does not
// own it. An engine switch alone leaves the public profile unchanged, so the
// room must be told again whenever the engine changes, not only when the
// profile does. These checks hold that a member's engine switch re-announces
// every room it is in, and that nothing re-announces when neither changes.
import { describe, expect, it } from "vitest";

import { createAnnounceProfileChange } from "./announceProfileChange.ts";

/** A bot of one room, on `instanceId`, with a public profile of its own. */
function host(instanceId: string | undefined) {
  const broadcasts: unknown[] = [];
  const bot = { id: "scout", name: "Scout", modelSelection: instanceId ? { instanceId, model: "fake" } : undefined };
  const state = {
    announcedProfiles: new Map<string, string>([["scout", JSON.stringify({ id: "scout", name: "Scout" })]]),
    announcedEngines: new Map<string, string | null>([["scout", instanceId ?? null]]),
    store: { bot: (id: string) => (id === "scout" ? bot : undefined), groups: [{ id: "room", memberIds: ["scout"] }] },
    botPublicProfile: (b: { id: string; name: string }) => ({ id: b.id, name: b.name }),
    publicGroupState: (group: { id: string }) => ({ kind: "group", group }),
    broadcast: (frame: unknown) => { broadcasts.push(frame); },
  };
  const announce = createAnnounceProfileChange(() => state as never) as (botId: string) => void;
  return { announce, broadcasts, bot, state };
}

describe("announceProfileChange: a member's engine switch re-announces its room (#7048)", () => {
  it("re-announces the room when the engine changes and the profile does not", () => {
    const { announce, broadcasts, bot } = host("vision");
    bot.modelSelection = { instanceId: "plain", model: "fake" };
    announce("scout");
    expect(broadcasts).toHaveLength(1);
  });

  it("says nothing when neither the profile nor the engine changed", () => {
    const { announce, broadcasts } = host("vision");
    announce("scout");
    expect(broadcasts).toHaveLength(0);
  });

  it("re-announces the room when the profile changes, as before", () => {
    const { announce, broadcasts, bot } = host("vision");
    bot.name = "Scout renamed";
    announce("scout");
    expect(broadcasts).toHaveLength(1);
  });
});
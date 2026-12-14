import { expect, it, vi } from "vitest";
import { cancelChannelMessage, drainChannelMessages, queueChannelMessage } from "../rooms/channel-queue.ts";
import { postGroupQueueSteer } from "./groups-http-queue.ts";
import type { GroupsHttpDeps, GroupsHttpScratch } from "./groups-http-types.ts";
import type { RouteContext } from "./table.ts";

it.each([
  ["steered", "next", true, { steered: true }, false],
  ["indeterminate", "next", true, { steered: true }, false],
  ["refused", "next", true, { queued: true, blockedBy: "turn" }, true],
  ["refused", "first", true, { queued: true }, true],
  ["refused", undefined, false, {}, false],
] as const)("reports %s with speaker %s and working=%s without replaying a delivery", async (outcome, next, working, expected, pending) => {
  const group = { id: "orchard", threadId: "harvest", dm: true };
  const item = queueChannelMessage(group.id, group.threadId, "Sort by color");
  const json = vi.fn();
  const appendMessage = vi.fn();
  const deps = {
    store: { group: () => group, bot: () => ({}), appendMessage },
    groupSpeakerBotId: vi.fn().mockReturnValueOnce("first").mockReturnValue(next),
    runningTurnInstance: () => ({ adapter: { capabilities: { queueing: true }, steer: async () => outcome } }),
    groupThreadIsWorking: () => working,
    groupIsWorking: () => working,
    drainQueuedChannelSends: () => drainChannelMessages((_, thread) => thread !== group.threadId, () => {}),
    profileName: () => "Gardener",
  } as unknown as GroupsHttpDeps;
  const ctx = { method: "POST", path: `/api/groups/${group.id}/queue/${item.id}/steer`, readBody: async () => ({}), json };
  try {
    await postGroupQueueSteer(deps, ctx as unknown as RouteContext, {} as GroupsHttpScratch);
    const result = json.mock.calls[0]![2];
    expect(result).toMatchObject({ ok: true, threadId: group.threadId, ...expected });
    expect(result.queued).toBe(pending || undefined);
    expect(result.blockedBy).toBe("blockedBy" in expected ? expected.blockedBy : undefined);
    expect(appendMessage).toHaveBeenCalledTimes(outcome === "refused" ? 0 : 1);
  } finally {
    expect(cancelChannelMessage(group.id, item.id)).toBe(pending);
  }
});

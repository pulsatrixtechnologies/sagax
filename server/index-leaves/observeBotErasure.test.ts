import { describe, expect, it, vi } from "vitest";

import type { Store, StoreChange } from "../store.ts";
import { encodeSseDataFrame } from "../streams/sse-fanout.ts";
import { observeBotErasure } from "./observeBotErasure.ts";
import { createSseFrameFor } from "./sseFrameFor.ts";

const projector = (kind: "solo" | "perspicax") => createSseFrameFor(() => ({
  IDENTITY: { kind }, STREAM_ID: "stream",
  peopleDmFrameAllowed: () => true,
  temporaryAgentFrame: () => false,
  viewerNotificationMuted: () => false,
  localPrincipalId: () => "ada",
  botTasksFrameAllowed: () => true,
  approvalViewerOf: () => undefined,
  scopeChannelApproval: () => ({ action: "keep" }),
  privateThreads: () => false,
  memberFrame: (_client: unknown, _seq: number, _payload: unknown, frame: string) => frame,
}));

describe("bot erasure frames", () => {
  it("broadcasts completion to the bot's former audience on live streams and replay", () => {
    let notify!: (change: StoreChange) => void;
    const store: Pick<Store, "onChange" | "deletionAudience"> = {
      onChange: (next) => { notify = next; return () => {}; },
    };
    const broadcast = vi.fn<(payload: Record<string, unknown>) => void>();
    observeBotErasure({
      store,
      principals: { list: () => [{ id: "ada" }, { id: "lin" }, { id: "max" }] },
      listedBotVisible: (_bot, id) => id !== "max",
      broadcast,
    });
    const audience = store.deletionAudience!({ visibility: { people: ["ada@example.test"] } } as never);
    notify({ type: "bot.deleted", botId: "nimbus" });
    expect(broadcast).not.toHaveBeenCalled();
    notify({ type: "bot.erased", botId: "nimbus", audience });
    expect(broadcast).toHaveBeenCalledTimes(1);

    const payload = broadcast.mock.calls[0]![0];
    const raw = encodeSseDataFrame("stream", 2, { ...payload, seq: 2 });
    const frameFor = projector("perspicax");
    const expected = encodeSseDataFrame("stream", 2, { kind: "bot.erased", botId: "nimbus", seq: 2 });
    const ada = { viewerId: "ada", viewer: { kind: "member", email: "ada@example.test" } };
    const lin = { viewerId: "lin", viewer: { kind: "member", email: "lin@example.test" } };
    const max = { viewerId: "max", admin: true, viewer: { kind: "all" } };
    for (const client of [ada, { ...ada, seen: { bots: new Set() } }]) {
      expect(frameFor(client, 2, payload, raw, raw)).toBe(expected);
    }
    expect(frameFor(lin, 2, payload, raw, raw)).toBeNull();
    expect(frameFor(max, 2, payload, raw, raw)).toBeNull();
    expect(frameFor({ viewer: { kind: "all" } }, 2, payload, raw, raw)).toBeNull();
  });

  it("projects a legacy completion only to an unfiltered solo stream", () => {
    const payload = { kind: "bot.erased", botId: "nimbus" };
    const raw = encodeSseDataFrame("stream", 2, { ...payload, seq: 2 });
    const frameFor = projector("solo");
    expect(frameFor({ viewer: { kind: "all" } }, 2, payload, raw, raw)).toBe(raw);
    expect(frameFor({ viewer: { kind: "member" } }, 2, payload, raw, raw)).toBeNull();
  });
});

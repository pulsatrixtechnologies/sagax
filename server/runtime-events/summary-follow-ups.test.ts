import { describe, expect, it, vi } from "vitest";

import { SpecialTokenFilter } from "../harness/special-token-filter.ts";
import type { RuntimeEvent } from "../contracts.ts";
import { handleItemEvents } from "./items.ts";

const bot = { id: "atlas" };
const ctx = () => ({ bot, pushMessage: vi.fn(), pushAssistantText: vi.fn(), staleAssistant: false, liveTurnId: "turn-1" });
const textEvent = (text: string): RuntimeEvent => ({
  provider: "acp", providerInstanceId: "desk", threadId: "thread-1", turnId: "turn-1", createdAt: "2026-12-12T12:00:00.000Z",
  eventId: "c", type: "item.completed", itemType: "assistant_text", text,
} as RuntimeEvent);

describe("summary follow-ups on a final reply", () => {
  it("drafts only for an eligible final reply", () => {
    const draft = vi.fn();
    const host = {
      draftSummaryFollowUps: draft,
      decodeGeneratedImage: () => { throw new Error("stop before the disk"); },
      turnAttachmentKey: () => "k",
      turnAttachmentsByTurn: new Map(),
    };
    handleItemEvents(textEvent("The desk is ready."), ctx(), host);
    expect(draft).toHaveBeenCalledWith(bot, "thread-1", "The desk is ready.", "turn-1");

    draft.mockClear();
    handleItemEvents({ ...textEvent("The request was cancelled by the client."), eventId: "stop" } as RuntimeEvent, ctx(), host);
    handleItemEvents({ ...textEvent("   "), eventId: "blank" } as RuntimeEvent, ctx(), host);
    handleItemEvents({ type: "item.started", itemType: "assistant_text", threadId: "thread-1", text: "partial" }, ctx(), host);
    handleItemEvents({ ...textEvent(""), eventId: "image", itemType: "assistant_image", data: "aa" } as RuntimeEvent, ctx(), host);
    const quiet = ctx();
    quiet.bot = undefined as unknown as typeof bot;
    handleItemEvents(textEvent("No bot."), quiet, host);
    expect(draft).not.toHaveBeenCalled();

    const filter = new SpecialTokenFilter(() => true);
    const withChoices = filter.filter(textEvent("Ready.\n<next>One\nTwo</next>")).find((event) => event.type === "item.completed");
    expect(withChoices).toBeDefined();
    handleItemEvents(withChoices, ctx(), host);
    expect(draft).not.toHaveBeenCalled();
  });
});

import { describe, expect, it, vi } from "vitest";

import { turnPromptMetadata } from "../messages/follow-up-suggestions.ts";
import { followUpSuggestionsOf, SpecialTokenFilter } from "../harness/special-token-filter.ts";
import type { RuntimeEvent } from "../contracts.ts";
import { draftEligibleFinalFollowUps, handleItemEvents } from "./items.ts";

const bot = { id: "atlas" };
const ctx = () => ({ bot, pushMessage: vi.fn(), pushAssistantText: vi.fn(), staleAssistant: false, liveTurnId: "turn-1" });
const textEvent = (text: string): RuntimeEvent => ({
  provider: "acp", providerInstanceId: "desk", threadId: "thread-1", turnId: "turn-1", createdAt: "2026-12-12T12:00:00.000Z",
  eventId: "c", type: "item.completed", itemType: "assistant_text", text,
} as RuntimeEvent);

describe("summary follow-ups on a final reply", () => {
  const rows: Array<{ id: string; role: string; kind: string; turnId: string; text?: string; followUpSuggestions?: string[] }> = [
    { id: "progress", role: "bot", kind: "text", turnId: "turn-1", text: "Looking that up." },
    { id: "step", role: "bot", kind: "tool", turnId: "turn-1" },
    { id: "final", role: "bot", kind: "text", turnId: "turn-1", text: "The desk is ready." },
  ];
  const hostFor = (draft: ReturnType<typeof vi.fn>, active: typeof rows = rows) => ({
    // A successful direct fixture represents a sender who opted in at prompt time.
    turnPromptBytes: new Map([["thread-1", turnPromptMetadata({ stable: "", volatile: "" }, bot.id)]]),
    draftSummaryFollowUps: draft,
    decodeGeneratedImage: () => { throw new Error("stop before the disk"); },
    turnAttachmentKey: () => "k",
    turnAttachmentsByTurn: new Map(),
    store: { activePath: () => active },
  });
  const done = (ok: boolean, eventId = "done"): RuntimeEvent => ({
    provider: "acp", providerInstanceId: "desk", threadId: "thread-1", turnId: "turn-1",
    createdAt: "2026-12-12T12:00:00.000Z", eventId, type: "turn.completed", ok,
  } as RuntimeEvent);

  it("drafts once for the room member who replied, even if completion repeats", () => {
    const draft = vi.fn();
    const room = { group: { memberIds: [bot.id] }, speaker: { botId: bot.id } };
    const host = hostFor(draft);
    Object.assign(host.store, { bot: (id: string) => id === bot.id ? bot : undefined });
    draftEligibleFinalFollowUps(done(true), room, host);
    draftEligibleFinalFollowUps(done(true), room, host);
    expect(draft).toHaveBeenCalledTimes(1);
    expect(draft).toHaveBeenCalledWith(bot, "thread-1", "The desk is ready.", "turn-1");
  });

  it("skips unattended routines and senders who did not opt in", () => {
    const draft = vi.fn();
    const host = { ...hostFor(draft), turnPromptBytes: new Map([["thread-1", { followUps: false }]]) };
    draftEligibleFinalFollowUps(done(true), { ...ctx(), routineRun: { id: "routine" } }, hostFor(draft));
    draftEligibleFinalFollowUps(done(true), ctx(), host);
    expect(draft).not.toHaveBeenCalled();
  });

  it("drafts only for an eligible final reply", () => {
    const draft = vi.fn();
    const host = hostFor(draft);
    handleItemEvents(textEvent("Looking that up."), ctx(), host);
    handleItemEvents(textEvent("The desk is ready."), ctx(), host);
    expect(draft).not.toHaveBeenCalled();

    draftEligibleFinalFollowUps(done(false, "failed"), ctx(), host);
    expect(draft).not.toHaveBeenCalled();

    draftEligibleFinalFollowUps(done(true), ctx(), host);
    expect(draft).toHaveBeenCalledTimes(1);
    expect(draft).toHaveBeenCalledWith(bot, "thread-1", "The desk is ready.", "turn-1");

    draft.mockClear();
    draftEligibleFinalFollowUps(done(true, "stop"), ctx(), hostFor(draft, [
      { id: "final", role: "bot", kind: "text", turnId: "turn-1", text: "The request was cancelled by the client." },
    ]));
    draftEligibleFinalFollowUps(done(true, "blank"), ctx(), hostFor(draft, [
      { id: "final", role: "bot", kind: "text", turnId: "turn-1", text: "   " },
    ]));
    handleItemEvents({ type: "item.started", itemType: "assistant_text", threadId: "thread-1", text: "partial" }, ctx(), host);
    handleItemEvents({ ...textEvent(""), eventId: "image", itemType: "assistant_image", data: "aa" } as RuntimeEvent, ctx(), host);
    const quiet = ctx();
    quiet.bot = undefined as unknown as typeof bot;
    draftEligibleFinalFollowUps(done(true, "quiet"), quiet, hostFor(draft));
    expect(draft).not.toHaveBeenCalled();

    const filter = new SpecialTokenFilter(() => true);
    const withChoices = filter.filter(textEvent("Ready.\n<next>One\nTwo</next>")).find((event) => event.type === "item.completed");
    expect(withChoices).toBeDefined();
    const choices = followUpSuggestionsOf(withChoices!);
    expect(choices?.length).toBeGreaterThan(0);
    draftEligibleFinalFollowUps(done(true, "choices"), ctx(), hostFor(draft, [
      { id: "final", role: "bot", kind: "text", turnId: "turn-1", text: "Ready.", followUpSuggestions: choices },
    ]));
    expect(draft).not.toHaveBeenCalled();
  });

  it("does not draft a stopped turn or progress that precedes the last tool", () => {
    const draft = vi.fn();
    const progress = { id: "progress", role: "bot", kind: "text", turnId: "turn-1", text: "Looking that up." };
    const tool = { id: "step", role: "bot", kind: "activity", turnId: "turn-1", tool: { name: "search" } };
    const final = { id: "final", role: "bot", kind: "text", turnId: "turn-1", text: "The desk is ready." };
    const stopped = {
      provider: "acp", providerInstanceId: "desk", threadId: "thread-1", turnId: "turn-1",
      createdAt: "2026-12-12T12:00:00.000Z", eventId: "stopped", type: "turn.completed", ok: true, stopReason: "cancelled",
    } as RuntimeEvent;
    draftEligibleFinalFollowUps(stopped, ctx(), hostFor(draft, [progress, tool]));
    draftEligibleFinalFollowUps(stopped, ctx(), hostFor(draft, [progress, tool, final]));
    const cuts = new Map([["thread-1", "turn-1"]]);
    draftEligibleFinalFollowUps(done(true, "cut"), ctx(), { ...hostFor(draft, [progress, tool, final]), stoppedTurns: cuts });
    draftEligibleFinalFollowUps(done(true, "progress"), ctx(), hostFor(draft, [progress, tool]));
    const boundStop = { ...done(true, "bound-stop"), turnId: undefined } as RuntimeEvent;
    draftEligibleFinalFollowUps(boundStop, { ...ctx(), completedTurnId: "turn-1" }, { ...hostFor(draft, [progress, tool, final]), stoppedTurns: cuts });
    expect(draft).not.toHaveBeenCalled();
    const otherStop = new Map([["thread-1", "turn-9"]]);
    const boundOther = { ...done(true, "bound-other"), turnId: undefined } as RuntimeEvent;
    draftEligibleFinalFollowUps(boundOther, { ...ctx(), completedTurnId: "turn-1" }, { ...hostFor(draft, [progress, tool, final]), stoppedTurns: otherStop });
    draftEligibleFinalFollowUps(done(true, "after"), ctx(), hostFor(draft, [progress, tool, final]));
    expect(draft).toHaveBeenCalledTimes(2);
    expect(draft).toHaveBeenCalledWith(bot, "thread-1", "The desk is ready.", "turn-1");
  });
});

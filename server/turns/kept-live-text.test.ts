// The words a stopped reply had written (server/turns/kept-live-text.ts, #10178).
import { describe, expect, it } from "vitest";

import type { RuntimeEvent } from "../../shared/runtime-events.ts";
import { KEPT_LIVE_TEXT_MAX, KeptLiveText, keptLiveText } from "./kept-live-text.ts";
import { MemberLiveText } from "../people/member-live-text.ts";

const base = { eventId: "e", provider: "claudeAgent", createdAt: "2026-12-22T00:00:00Z" } as const;
const delta = (threadId: string, text: string, streamKind: "assistant_text" | "reasoning_text" = "assistant_text") =>
  ({ ...base, threadId, type: "content.delta", streamKind, delta: text }) as unknown as RuntimeEvent;
const event = (threadId: string, extra: Record<string, unknown>) => ({ ...base, threadId, ...extra }) as unknown as RuntimeEvent;

describe("KeptLiveText", () => {
  it("keeps the assistant text being written, never the reasoning, and clears it when the words land", () => {
    const kept = new KeptLiveText();
    kept.observe(delta("t1", "Half "));
    kept.observe(delta("t1", "thinking...", "reasoning_text"));
    kept.observe(delta("t1", "way."));
    kept.observe(delta("t2", "Other"));
    expect(kept.take("t1")).toBe("Half way.");
    expect(kept.take("t2")).toBe("Other");
    kept.observe(delta("t2", " more"));
    kept.observe(event("t2", { type: "item.completed", itemType: "assistant_text", text: "Other more" }));
    expect(kept.take("t2")).toBeNull();
  });

  it("takes once, and a new turn starts clean", () => {
    const kept = new KeptLiveText();
    kept.observe(delta("t1", "Words so far."));
    expect(kept.take("t1")).toBe("Words so far.");
    expect(kept.take("t1")).toBeNull();
    kept.observe(delta("t2", "First turn."));
    kept.observe(event("t2", { type: "turn.started" }));
    expect(kept.take("t2")).toBeNull();
  });

  it("is fed by MemberLiveText.observe, the bus's single feed (#10178 wiring)", () => {
    const live = new MemberLiveText();
    live.observe(delta("t9", "Written so far."));
    expect(keptLiveText.take("t9")).toBe("Written so far.");
    expect(keptLiveText.take("t9")).toBeNull();
  });

  it("keeps the newest characters only", () => {
    const kept = new KeptLiveText();
    kept.observe(delta("t1", "a".repeat(KEPT_LIVE_TEXT_MAX)));
    kept.observe(delta("t1", "END"));
    const text = kept.take("t1")!;
    expect(text.length).toBe(KEPT_LIVE_TEXT_MAX);
    expect(text.endsWith("END")).toBe(true);
  });
});
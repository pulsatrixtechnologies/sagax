import { describe, expect, it } from "vitest";
import { callChipTintStyle, liveBadgeFor, liveCallStartedAt } from "./LiveCallPill";
import type { LiveMediaState } from "@/lib/live-call-media";

const idle: LiveMediaState = { phase: "idle", callId: null, botId: null, threadId: null, startedAt: null, muted: false, caption: "", heard: "", notice: null, needsKey: false, needsPro: false, busyWith: null, action: null, hangingUp: false };

describe("liveBadgeFor", () => {
  it("marks the bot this window is calling", () => {
    expect(liveBadgeFor("b1", { ...idle, phase: "live", botId: "b1" }, null)).toBe(true);
    expect(liveBadgeFor("b1", { ...idle, phase: "starting", botId: "b1" }, null)).toBe(true);
    expect(liveBadgeFor("b2", { ...idle, phase: "live", botId: "b1" }, null)).toBe(false);
  });
  it("marks a bot a phone is calling, and clears when the call ends", () => {
    const server = { callId: "c", botId: "b1", threadId: "t1", client: "android", voice: "marin", startedAt: 0, status: "live" } as const;
    expect(liveBadgeFor("b1", idle, server)).toBe(true);
    expect(liveBadgeFor("b1", idle, { ...server, status: "ended" })).toBe(false);
  });
  it("marks a voice-mode call bot", () => {
    expect(liveBadgeFor("b1", idle, null, "b1")).toBe(true);
    expect(liveBadgeFor("b2", idle, null, "b1")).toBe(false);
  });
});

describe("liveCallStartedAt", () => {
  it("prefers the voice-mode start, then Live media, then the server", () => {
    expect(liveCallStartedAt("b1", idle, null, { botId: "b1", startedAt: 42 })).toBe(42);
    expect(liveCallStartedAt("b1", { ...idle, phase: "live", botId: "b1", startedAt: 10 }, null, null)).toBe(10);
    const server = { callId: "c", botId: "b1", threadId: "t1", client: "ios" as const, voice: "marin", startedAt: 7, status: "live" as const };
    expect(liveCallStartedAt("b1", idle, server, null)).toBe(7);
    expect(liveCallStartedAt("b2", idle, server, null)).toBeNull();
  });
});

describe("callChipTintStyle", () => {
  it("tints with a dark wash of the bot colour", () => {
    const style = callChipTintStyle("violet");
    expect(style.backgroundColor).toContain("color-mix");
    expect(style.color).toBe("#fff");
  });
});

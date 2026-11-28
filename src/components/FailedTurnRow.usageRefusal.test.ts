// A turn the engine account refused at its usage limit, as the two places read the
// same stored row. Neither says anything: the conversation's one limit line carries
// the refusal, and the turn moves to a model the plan includes on its own
// (D-20261130-040). That holds in a room's chip as it does in a 1:1 chat, before the
// reset the row named and after it (RoomToolChip renders FailedTurnRow).
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Bot, Group, InstanceInfo, Message } from "@/state/store";
import { setLocale } from "@/lib/i18n";
import { isEngineLimitFailure } from "@/lib/failed-turn";
import { failedTurnTool } from "../../shared/failed-turn";

const fixture = vi.hoisted(() => {
  vi.stubGlobal("window", {});
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
  return {
    dispatch: vi.fn(),
    advanced: false,
    ownerOrAdmin: null as boolean | null,
    bots: [] as Bot[],
    groups: [] as Group[],
    config: {} as Record<string, unknown>,
  };
});
vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return { ...original, useStore: () => ({
    state: { ...original.initialState, config: fixture.config, instances: [] as InstanceInfo[], bots: fixture.bots, groups: fixture.groups },
    dispatch: fixture.dispatch, refreshInstances: vi.fn(), refreshModels: vi.fn(),
  }) };
});
vi.mock("./DesktopCapabilities", async (importOriginal) => ({
  ...await importOriginal<typeof import("./DesktopCapabilities")>(),
  useDesktopCapabilities: () => ({ capabilities: { dictation: { available: false }, host: { packaged: true, platform: "darwin" }, localComputer: { available: true } }, ready: true }),
  useCaptionChrome: () => ({}),
}));
vi.mock("@/lib/interface-mode", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/interface-mode")>(),
  useAdvancedMode: () => fixture.advanced,
}));
vi.mock("@/lib/use-owner-or-admin", () => ({ useOwnerOrAdmin: () => fixture.ownerOrAdmin }));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));

const { FailedTurnRow } = await import("./ChatView");
const { RoomToolChip } = await import("./GroupView.tsx-parts/RoomToolChip");

/** The row as the server stores it: the engine's own limit words and when it said the
 * window opens again. `at` is when the row landed, always before that reset. */
const HOUR = 3_600_000;
const LIMIT_WORDS = "You have hit your weekly limit. It resets at 9:00 tomorrow.";
const refusal = (resetsAt?: number) => failedTurnTool(LIMIT_WORDS, resetsAt === undefined ? {} : { limitResetsAt: resetsAt });
const roomMessage = (tool: ReturnType<typeof refusal>, at: number): Message => ({
  id: "turn-1", at, role: "bot", kind: "activity", from: { botId: "scout", name: "Scout", color: "blue" }, tool,
}) as unknown as Message;

const chip = (message: Message) => renderToStaticMarkup(createElement(RoomToolChip, { message, roomId: "room-1" }));

beforeEach(() => {
  setLocale("en");
  fixture.bots = [{ id: "scout", name: "Scout", computer: "cloud", modelSelection: { instanceId: "claude", model: "m" } } as Bot];
  fixture.groups = [{ id: "room-1", threadId: "room-thread" } as Group];
  fixture.config = {};
});

describe("a usage refusal in a room", () => {
  it("says nothing while the reset the row named is still ahead", () => {
    expect(chip(roomMessage(refusal(Date.now() + HOUR), Date.now() - HOUR))).toBe("");
  });

  it("says nothing once that reset has passed", () => {
    // The refusal is history by then, and the conversation's limit line has already
    // moved on: no folded notice, no red failure card, no Retry, no sign-in card.
    const earlier = Date.now() - HOUR;
    const html = chip(roomMessage(refusal(earlier), earlier - HOUR));
    expect(html).toBe("");
    expect(html).not.toContain("<details");
    expect(html).not.toContain("Try again");
    expect(html).not.toMatch(/border-danger/);
  });

  it("says nothing for a refusal whose row never carried a reset time", () => {
    expect(chip(roomMessage(refusal(), Date.now() - HOUR))).toBe("");
  });
});

describe("the same row in a 1:1 chat", () => {
  it("stays hidden, past reset or not", () => {
    // ChatView's row list returns before this row for any limit failure
    // (MessagesListItem); FailedTurnRow itself refuses the row too, so a place that
    // reached it directly would still show nothing.
    expect(isEngineLimitFailure(refusal(Date.now() - HOUR))).toBe(true);
    const earlier = Date.now() - HOUR;
    expect(renderToStaticMarkup(createElement(FailedTurnRow, { tool: refusal(earlier), engine: undefined, botId: "scout", threadId: "thread-scout" }))).toBe("");
    expect(renderToStaticMarkup(createElement(FailedTurnRow, { tool: refusal(Date.now() + HOUR), engine: undefined, botId: "scout", threadId: "thread-scout" }))).toBe("");
  });
});

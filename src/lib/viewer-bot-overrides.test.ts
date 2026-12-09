// Which bots keep a personal model and mode: a member or an admin on an
// organization server, looking at someone else's bot (the composer, the bot's
// card and the model window all ask this one function).
import { describe, expect, it, vi } from "vitest";
import type { ConfigStatus } from "@/state/store";

vi.mock("@/state/store", () => ({ api: vi.fn(async () => ({})) }));

const { viewerLocalBotSettings } = await import("./viewer-bot-overrides");

const config = (viewer: Record<string, unknown> | undefined): ConfigStatus =>
  ({ viewer, profile: { email: "me@example.test" } } as unknown as ConfigStatus);

const member = { role: "member", operator: false, principalId: "person-a" };
const admin = { role: "admin", operator: false, principalId: "person-a" };
const theirs = { ownerUserId: "person-b" };
const mine = { ownerUserId: "person-a" };

describe("viewerLocalBotSettings", () => {
  it("is true for a member on someone else's bot", () => {
    expect(viewerLocalBotSettings(config(member), theirs)).toBe(true);
  });

  it("is true for an admin on someone else's bot", () => {
    expect(viewerLocalBotSettings(config(admin), theirs)).toBe(true);
  });

  it("is false on the person's own bot and on the solo operator's", () => {
    expect(viewerLocalBotSettings(config(member), mine)).toBe(false);
    expect(viewerLocalBotSettings(config(member), { ownerUserId: "local-owner" })).toBe(false);
    expect(viewerLocalBotSettings(config(member), {})).toBe(false);
  });

  it("is false with no viewer, an operator, or an older server that names none", () => {
    expect(viewerLocalBotSettings(config(undefined), theirs)).toBe(false);
    expect(viewerLocalBotSettings(config({ role: "owner", operator: true }), theirs)).toBe(false);
    expect(viewerLocalBotSettings(null, theirs)).toBe(false);
  });
});
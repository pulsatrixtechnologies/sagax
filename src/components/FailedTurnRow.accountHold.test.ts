// [M-20261207-077] A refused account is not a red row in the chat, new or
// already stored. The selector grays the model. The sentence is the one
// engineFailureMessage writes for a plan that does not allow this use.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Bot, Group, InstanceInfo } from "@/state/store";
import { setLocale } from "@/lib/i18n";
import { failedTurnTool } from "../../shared/failed-turn";

const ACCESS = 'Claude refused to run this bot: this Claude account does not allow it here (HTTP 403; Claude says: "Your organization has disabled Claude subscription access"). Connect Claude with an API key in Settings, or switch this bot to another engine. Until then, this bot\'s backup engine answers when it has one.';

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

beforeEach(() => setLocale("en"));

describe("a refused account draws no red row", () => {
  it("hides the stored plan-access sentence, including its Retry button", () => {
    const markup = renderToStaticMarkup(createElement(FailedTurnRow, {
      tool: failedTurnTool(ACCESS),
      engine: undefined,
      onRetry: () => {},
    }));
    expect(markup).toBe("");
  });
});

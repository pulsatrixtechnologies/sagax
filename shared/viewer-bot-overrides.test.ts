import { describe, expect, it } from "vitest";
import {
  applyViewerModelOverride,
  crossOwnerSettingsRefusal,
  isViewerOverridePatch,
  sharedBotForViewer,
  viewerWantsBotNotification,
} from "./viewer-bot-overrides.ts";
import type { ModelSelection } from "./wire.ts";

const ADA = "pr_11111111-1111-4111-8111-111111111111";
const BOB = "pr_22222222-2222-4222-8222-222222222222";

const selection: ModelSelection = { instanceId: "claude", model: "opus", effort: "high", variant: "think" };

describe("cross-owner model write", () => {
  it("refuses a viewer writing the owner's model or notifications", () => {
    expect(crossOwnerSettingsRefusal({
      organization: true, ownerUserId: BOB, actorId: ADA, writesModel: true, writesNotifications: false,
    })).toBe("model");
    expect(crossOwnerSettingsRefusal({
      organization: true, ownerUserId: BOB, actorId: ADA, writesModel: false, writesNotifications: true,
    })).toBe("notifications");
  });

  it("lets the owner write, and a solo server keeps its record", () => {
    expect(crossOwnerSettingsRefusal({
      organization: true, ownerUserId: BOB, actorId: BOB, writesModel: true, writesNotifications: true,
    })).toBeNull();
    expect(crossOwnerSettingsRefusal({
      organization: false, ownerUserId: BOB, actorId: ADA, writesModel: true, writesNotifications: false,
    })).toBeNull();
    expect(sharedBotForViewer("local-owner", ADA)).toBe(false);
    expect(sharedBotForViewer("", ADA)).toBe(false);
  });
});

describe("viewer turn selection", () => {
  it("lets a viewer's pinned model win over the owner's Auto, and keeps Auto otherwise", () => {
    const auto: ModelSelection = { instanceId: "claude", model: "opus", auto: true };
    expect(applyViewerModelOverride(auto, { model: { instanceId: "codex", model: "gpt" }, updatedAt: 1 }, () => true)).toEqual({ instanceId: "codex", model: "gpt" });
    expect(applyViewerModelOverride(auto, { effort: null, updatedAt: 1 }, () => true).auto).toBe(true);
  });

  it("uses the override and leaves the bot selection untouched", () => {
    const before = { ...selection };
    const next = applyViewerModelOverride(selection, {
      model: { instanceId: "grok", model: "grok-4" },
      effort: "low",
      updatedAt: 1,
    }, () => true);
    expect(selection).toEqual(before);
    expect(next).toEqual({ instanceId: "grok", model: "grok-4", effort: "low" });
  });

  it("falls back to the bot when the viewer set nothing, and drops an effort the engine does not offer", () => {
    expect(applyViewerModelOverride(selection, undefined, () => true)).toBe(selection);
    expect(applyViewerModelOverride(selection, { updatedAt: 1 }, () => true)).toBe(selection);
    const dropped = applyViewerModelOverride(selection, { effort: "max", updatedAt: 1 }, () => false);
    expect(dropped.effort).toBeUndefined();
    expect(dropped.model).toBe("opus");
    expect(selection.effort).toBe("high");
  });

  it("keeps this person's effort under Auto until the turn's engine is chosen (D-20261126-017)", () => {
    // The engine switch case: the bot's base engine cannot take "max", but
    // the engine Auto keeps for the turn can. The level rides the selection;
    // autoPickForTurn checks it on the engine it picked.
    const auto: ModelSelection = { instanceId: "base-engine", model: "base-model", auto: true };
    const offeredOnlyElsewhere = (level: string, instanceId: string) => instanceId === "kept-engine" && level === "max";
    const next = applyViewerModelOverride(auto, { effort: "max", updatedAt: 1 }, offeredOnlyElsewhere);
    expect(next).toEqual({ instanceId: "base-engine", model: "base-model", auto: true, effort: "max" });
    // A pinned model still drops an effort its own engine does not offer.
    const pinned = applyViewerModelOverride(auto, { model: { instanceId: "base-engine", model: "base-model" }, effort: "max", updatedAt: 2 }, offeredOnlyElsewhere);
    expect(pinned.effort).toBeUndefined();
    // And a mode's turn keeps the level too: the mode's engine is chosen the same way.
    const mode = applyViewerModelOverride(auto, { mode: "auto", effort: "max", updatedAt: 3 }, offeredOnlyElsewhere);
    expect(mode).toMatchObject({ auto: true, effort: "max" });
  });

  it("treats a null effort as the provider default", () => {
    const next = applyViewerModelOverride(selection, { effort: null, updatedAt: 1 }, () => true);
    expect(next.effort).toBeUndefined();
    expect(next.variant).toBe("think");
  });

  it("runs this person's mode, and a later pin replaces that mode", () => {
    const auto: ModelSelection = { instanceId: "claude", model: "opus", auto: true, mode: "fast" };
    const next = applyViewerModelOverride(auto, { mode: "expert", updatedAt: 1 }, () => true);
    expect(next).toEqual({ instanceId: "claude", model: "opus", auto: true, mode: "expert" });
    const pinned = applyViewerModelOverride(next, { model: { instanceId: "grok", model: "grok-4" }, updatedAt: 2 }, () => true);
    expect(pinned).toEqual({ instanceId: "grok", model: "grok-4" });
    expect(isViewerOverridePatch({ mode: "expert", model: null })).toBe(true);
    expect(isViewerOverridePatch({ mode: "sideways" })).toBe(false);
  });
});

describe("viewer notification choice", () => {
  it("follows the viewer's override and the bot switch otherwise", () => {
    expect(viewerWantsBotNotification({ botNotifications: false, ownerId: BOB, viewerId: ADA, override: true })).toBe(true);
    expect(viewerWantsBotNotification({ botNotifications: true, ownerId: BOB, viewerId: ADA, override: false })).toBe(false);
    expect(viewerWantsBotNotification({ botNotifications: false, ownerId: BOB, viewerId: ADA, override: undefined })).toBe(false);
    expect(viewerWantsBotNotification({ botNotifications: true, ownerId: BOB, viewerId: ADA, override: undefined })).toBe(true);
    expect(viewerWantsBotNotification({ botNotifications: false, ownerId: BOB, viewerId: BOB, override: true })).toBe(false);
  });
});

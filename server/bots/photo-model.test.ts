import { describe, expect, it } from "vitest";

import { checkedPhotoModel, type PhotoModelDeps } from "./photo-model.ts";

const deps = (over: Partial<PhotoModelDeps> = {}): PhotoModelDeps => ({
  checked: (raw) => {
    const value = raw as { instanceId?: unknown; model?: unknown; effort?: "high" };
    if (typeof value?.instanceId !== "string" || !value.instanceId) return { ok: false, status: 400, error: "modelSelection.instanceId is required" };
    if (value.instanceId === "hidden") return { ok: false, status: 403, error: "Your organization does not offer this model provider for a new choice." };
    return { ok: true, selection: { instanceId: value.instanceId, model: String(value.model), ...(value.effort ? { effort: value.effort } : {}) } };
  },
  engine: (instanceId) => (instanceId === "computer" || instanceId === "writer" ? { images: true } : instanceId === "blind" ? { images: false } : undefined),
  main: { instanceId: "writer", model: "nimbus-large" },
  ...over,
});

describe("saving a bot's photo model (upstream #8668)", () => {
  it("keeps the engine and the model only", () => {
    expect(checkedPhotoModel({ instanceId: "computer", model: "acme-vision", effort: "high" }, deps())).toEqual({ ok: true, value: { instanceId: "computer", model: "acme-vision" } });
  });

  it("keeps none for null, and none for the model the bot already writes with", () => {
    expect(checkedPhotoModel(null, deps())).toEqual({ ok: true, value: undefined });
    expect(checkedPhotoModel({ instanceId: "writer", model: "nimbus-large" }, deps())).toEqual({ ok: true, value: undefined });
  });

  it("keeps the bot's base model as a photo model when the bot is on Auto, which picks another one per turn", () => {
    expect(checkedPhotoModel({ instanceId: "writer", model: "nimbus-large" }, deps({ main: { instanceId: "writer", model: "nimbus-large", auto: true } })))
      .toEqual({ ok: true, value: { instanceId: "writer", model: "nimbus-large" } });
  });

  it("refuses what the bot's own model would be refused for, in the field's own name", () => {
    expect(checkedPhotoModel({ model: "acme-vision" }, deps())).toEqual({ ok: false, status: 400, error: "imageModelSelection.instanceId is required" });
    expect(checkedPhotoModel({ instanceId: "hidden", model: "acme-vision" }, deps())).toMatchObject({ ok: false, status: 403 });
  });

  it("refuses an engine this server does not have, and one that takes no pictures", () => {
    expect(checkedPhotoModel({ instanceId: "gone", model: "acme-vision" }, deps())).toEqual({ ok: false, status: 400, error: 'photo model engine "gone" is not available' });
    expect(checkedPhotoModel({ instanceId: "blind", model: "acme-text" }, deps())).toEqual({ ok: false, status: 400, error: "This engine takes no pictures. Choose a model that reads images." });
  });
});

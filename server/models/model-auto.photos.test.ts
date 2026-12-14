// A bot's photo model (WireBot.imageModelSelection): the model its owner
// chose to read the pictures a message carries and to write that turn's
// answer. Pure, like the rest of model-auto: the engines usable for the
// turn are passed in.
import { describe, expect, it } from "vitest";

import { autoModelRecord, explainPick, pickPhotoModel, type AutoEngine, type CatalogLookup } from "./model-auto.ts";

const catalog: CatalogLookup = (_driver, id) => (id === "nimbus-large"
  ? { name: "Nimbus Large", reasoning: true, vision: true, context: 400_000, costInput: 4, costOutput: 20, releaseDate: "2026-09-01" }
  : undefined);

/** The bot's own engine: it writes, and its local row does not read pictures. */
const writer: AutoEngine = {
  instanceId: "writer", driverKind: "codex", displayName: "Nimbus", via: "subscription", effortLevels: ["low", "high"], images: true,
  models: { default: "nimbus-large", options: [{ id: "nimbus-large", label: "Nimbus Large" }] },
};
/** A model server on the person's computer: its rows are never ranked, a hand pick only. */
const computer: AutoEngine = {
  instanceId: "computer", driverKind: "pi", displayName: "This computer", via: "server", images: true,
  models: { default: "", options: [] },
  unranked: [{ id: "acme-vision", label: "Acme Vision", local: true }, { id: "acme-text", label: "Acme Text", local: true }],
};
const base = { instanceId: "writer", model: "nimbus-large", effort: "high" as const };
const photos = { instanceId: "computer", model: "acme-vision" };

describe("a bot's photo model", () => {
  it("takes a turn that carries pictures, a model of the person's computer included", () => {
    const pick = pickPhotoModel({ base, engines: [writer, computer], catalog, photos }, "orchestration");
    expect(pick?.selection).toEqual({ instanceId: "computer", model: "acme-vision" });
    expect(pick).toMatchObject({ reason: "photos", tier: "vision", taskClass: "vision", engineLabel: "This computer", modelLabel: "Acme Vision", fromEngineLabel: "Nimbus" });
    // a refusal goes back to the model the conversation writes with
    expect(pick?.chain).toEqual([{ instanceId: "computer", model: "acme-vision" }, { instanceId: "writer", model: "nimbus-large" }]);
  });

  it("says in one line which model answered", () => {
    const pick = pickPhotoModel({ base, engines: [writer, computer], catalog, photos }, "orchestration")!;
    expect(explainPick(pick)).toBe("Photos: Acme Vision on This computer answered this message.");
    expect(autoModelRecord(pick, 7)).toMatchObject({ reason: "photos", instanceId: "computer", model: "acme-vision", at: 7 });
  });

  it("keeps the bot's effort when the photo model is another model of its own engine", () => {
    const both: AutoEngine = { ...writer, models: { default: "nimbus-large", options: [...writer.models.options, { id: "nimbus-eye", label: "Nimbus Eye" }] } };
    const pick = pickPhotoModel({ base, engines: [both], catalog, photos: { instanceId: "writer", model: "nimbus-eye" } }, "orchestration");
    expect(pick?.selection).toEqual({ instanceId: "writer", model: "nimbus-eye", effort: "high" });
    expect(pick?.fromEngineLabel).toBeUndefined();
    expect(explainPick(pick!)).toBe("Photos: Nimbus Eye answered this message.");
  });

  it("changes nothing when none is set, or when it is the model the turn already runs on", () => {
    expect(pickPhotoModel({ base, engines: [writer, computer], catalog }, "orchestration")).toBeNull();
    expect(pickPhotoModel({ base, engines: [writer, computer], catalog, photos: { instanceId: "writer", model: "nimbus-large" } }, "orchestration")).toBeNull();
  });

  it("leaves the turn on the bot's model when the photo model cannot run now", () => {
    // its computer is closed: the engine is not among the usable ones
    expect(pickPhotoModel({ base, engines: [writer], catalog, photos }, "orchestration")).toBeNull();
    // the server no longer lists that model
    expect(pickPhotoModel({ base, engines: [writer, computer], catalog, photos: { instanceId: "computer", model: "acme-gone" } }, "orchestration")).toBeNull();
    // a refusal took it out for this payer
    expect(pickPhotoModel({ base, engines: [writer, computer], catalog, photos, skip: [photos] }, "orchestration")).toBeNull();
  });

  it("never sends pictures to an engine that takes none", () => {
    const blind: AutoEngine = { ...computer, images: undefined };
    expect(pickPhotoModel({ base, engines: [writer, blind], catalog, photos }, "orchestration")).toBeNull();
  });

  it("leaves the turn on the bot's model when the chosen row cannot read pictures", () => {
    const text: AutoEngine = { ...computer, unranked: [{ id: "acme-text", label: "Acme Text", local: true, images: false }] };
    expect(pickPhotoModel({ base, engines: [writer, text], catalog, photos: { instanceId: "computer", model: "acme-text" } }, "orchestration")).toBeNull();
    const dark: CatalogLookup = (driver, id) => id === "nimbus-eye" ? { name: "Nimbus Eye", vision: false } : catalog(driver, id);
    const both: AutoEngine = { ...writer, models: { default: "nimbus-large", options: [...writer.models.options, { id: "nimbus-eye", label: "Nimbus Eye" }] } };
    expect(pickPhotoModel({ base, engines: [both], catalog: dark, photos: { instanceId: "writer", model: "nimbus-eye" } }, "orchestration")).toBeNull();
    const announced: AutoEngine = { ...both, models: { default: "nimbus-large", options: both.models.options.map((option) => option.id === "nimbus-eye" ? { ...option, images: true } : option) } };
    expect(pickPhotoModel({ base, engines: [announced], catalog: dark, photos: { instanceId: "writer", model: "nimbus-eye" } }, "orchestration")?.selection.model).toBe("nimbus-eye");
  });
});

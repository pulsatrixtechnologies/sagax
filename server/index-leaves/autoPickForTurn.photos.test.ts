// A bot's photo model (WireBot.imageModelSelection) takes the turn of a
// message that carries pictures, on Auto, under a mode and on a model its
// owner picked, and only that turn.
import { describe, expect, it } from "vitest";

import type { AutoEngine, CatalogFacts } from "../models/model-auto.ts";
import { bareModelId } from "../models/model-auto.ts";
import { createAutoPickForTurn } from "./autoPickForTurn.ts";

const FACTS: Record<string, CatalogFacts> = {
  "nimbus-large": { name: "Nimbus Large", reasoning: true, vision: true, context: 400_000, costInput: 4, costOutput: 20, releaseDate: "2026-09-01" },
};
const writer: AutoEngine = {
  instanceId: "writer", driverKind: "codex", displayName: "Nimbus", effortLevels: ["low", "high"], images: true,
  models: { default: "nimbus-large", options: [{ id: "nimbus-large", label: "Nimbus Large" }] },
};
const computer: AutoEngine = {
  instanceId: "computer", driverKind: "pi", displayName: "This computer", images: true,
  models: { default: "", options: [] }, unranked: [{ id: "acme-vision", label: "Acme Vision", local: true }],
};
const PHOTO = { instanceId: "computer", model: "acme-vision" };

function world(input: { offered: readonly AutoEngine[]; limited?: readonly string[]; refused?: Array<{ instanceId: string; model: string }> }) {
  const host = {
    autoPayerKey: () => "ada",
    autoRefusalsFor: () => input.refused ?? [],
    autoEnginesFor: () => [...input.offered],
    orgEngineHidden: () => false,
    limitFailover: { autoExcluded: () => new Set<string>(input.limited ?? []), limitedUntil: () => null },
    autoCatalogLookup: (_driver: string, id: string) => FACTS[bareModelId(id)],
    autoModeModelsFor: () => ({}),
    attachmentsInText: (text: string) => ({ text, attachments: [] }),
    parsedQuickTask: (text: string) => ({ text, attachments: [] }),
    effortAcceptedByEngine: () => true,
    store: { taskByThread: () => undefined },
    autoRecordUsable: () => false,
  };
  return createAutoPickForTurn(() => host);
}
const bot = (selection: Record<string, unknown>, photo: typeof PHOTO | null = PHOTO) =>
  ({ id: "b1", title: "", soul: "", modelSelection: { instanceId: "writer", model: "nimbus-large", ...selection }, ...(photo ? { imageModelSelection: photo } : {}) });
const turn = (pickFor: ReturnType<typeof world>, selection: Record<string, unknown>, photos: number) =>
  pickFor({ bot: bot(selection), threadId: "t1", speaker: { origin: "person" }, role: "orchestration", text: "what is on this picture?", ...(photos ? { photos } : {}) });

describe("a bot on Auto with a photo model", () => {
  it("runs a message that carries pictures on it, and every other message as before", () => {
    const pickFor = world({ offered: [writer, computer] });
    expect(turn(pickFor, { auto: true }, 2)?.pick).toMatchObject({ reason: "photos", selection: PHOTO });
    expect(turn(pickFor, { auto: true }, 0)?.pick.selection).toMatchObject({ instanceId: "writer", model: "nimbus-large" });
  });

  it("holds under Fast, Expert and Heavy: the owner chose who reads pictures", () => {
    const pickFor = world({ offered: [writer, computer] });
    for (const mode of ["fast", "expert", "heavy"]) expect(turn(pickFor, { auto: true, mode }, 1)?.pick).toMatchObject({ reason: "photos", selection: PHOTO });
  });

  it("keeps High when the photos run on another engine that accepts it", () => {
    const lens: AutoEngine = {
      instanceId: "lens", driverKind: "codex", displayName: "Lens", effortLevels: ["low", "high"], images: true,
      models: { default: "lens-eye", options: [{ id: "lens-eye", label: "Lens Eye" }] },
    };
    const photo = { instanceId: "lens", model: "lens-eye" };
    const picked = world({ offered: [writer, lens] })({
      bot: bot({ auto: true, effort: "high" }, photo), threadId: "t1", speaker: { origin: "person" }, role: "orchestration", text: "what is on this picture?", photos: 1,
    });
    expect(picked?.pick.selection).toEqual({ instanceId: "lens", model: "lens-eye", effort: "high" });
  });

  it("goes on as before while the photo model cannot run", () => {
    const pickFor = world({ offered: [writer] });
    expect(turn(pickFor, { auto: true }, 1)?.pick.selection).toMatchObject({ instanceId: "writer", model: "nimbus-large" });
  });
});

describe("the effort of a photo turn on a model of the owner's own list (#5658)", () => {
  it("follows the work among the levels that row announces", () => {
    const owned = { instanceId: "writer", model: "acme-eye" };
    const host = {
      autoPayerKey: () => "ada",
      autoRefusalsFor: () => [],
      autoEnginesFor: () => [{ ...writer, effortLevels: ["low", "medium", "high"] }],
      limitFailover: { autoExcluded: () => new Set<string>() },
      autoCatalogLookup: (_driver: string, id: string) => FACTS[bareModelId(id)],
      parsedQuickTask: (text: string) => ({ text, attachments: [] }),
      registry: { get: () => ({ instanceId: "writer" }) },
      effectiveBotOwner: () => "ada",
      instanceModelsForViewer: () => ({ options: [{ id: "acme-eye", label: "Acme Eye", local: true, effortLevels: ["medium"] }] }),
    };
    const picked = createAutoPickForTurn(() => host)({ bot: bot({ auto: true }, owned), threadId: "t1", speaker: { origin: "person" }, role: "orchestration", text: "what is on this picture?", photos: 1 });
    expect(picked?.pick.selection).toEqual({ ...owned, effort: "medium" });
  });
});

describe("a bot on a model its owner picked, with a photo model", () => {
  const detour = (pickFor: ReturnType<typeof world>, selection: Record<string, unknown> = {}, photo: typeof PHOTO | null = PHOTO) => {
    const record = bot(selection, photo);
    return pickFor.photoDetour(record, record.modelSelection, { origin: "person" }, false);
  };

  it("is never an Auto turn: the conversation keeps its model", () => {
    expect(turn(world({ offered: [writer, computer] }), {}, 1)).toBeNull();
  });

  it("detours a turn with pictures to the photo model", () => {
    expect(detour(world({ offered: [writer, computer] }))).toMatchObject({ reason: "photos", selection: PHOTO, chain: [PHOTO, { instanceId: "writer", model: "nimbus-large" }] });
  });

  it("stays on the bot's model with no photo model, at the photo model's usage limit, after its refusal, or under Auto", () => {
    expect(detour(world({ offered: [writer, computer] }), {}, null)).toBeNull();
    expect(detour(world({ offered: [writer, computer], limited: ["computer"] }))).toBeNull();
    expect(detour(world({ offered: [writer, computer], refused: [PHOTO] }))).toBeNull();
    expect(detour(world({ offered: [writer, computer] }), { auto: true })).toBeNull();
  });
});

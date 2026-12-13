import { describe, expect, it, vi } from "vitest";

import {
  resolveTitleChoice,
  summaryWritersOnCatalog,
  titleChoiceForOwner,
  titleEngineFor,
  type CatalogRow,
  type LiveEngine,
  type TitleBot,
  type TitleHost,
} from "./owner-title-writer.ts";

const bot: TitleBot = {
  id: "bot-lumen",
  name: "Lumen",
  modelSelection: { instanceId: "bot-engine", model: "bot-model" },
  ownerUserId: "person-ada",
};

const summary = { instanceId: "small-engine", model: "small-task" };

function engine(instanceId: string, generate = true): LiveEngine {
  return {
    instanceId,
    driverKind: "demo",
    ...(generate ? { generateText: vi.fn(async () => "written") } : {}),
  };
}

describe("which model may name a chat", () => {
  it("keeps only live engines the catalog still offers", () => {
    const catalog: CatalogRow[] = [
      { instanceId: "off", enabled: false, models: { options: [{ id: "hidden" }] } },
      { instanceId: "small-engine", models: { options: [{ id: "small-task" }, { id: "small-task" }, { id: "" }] } },
      { instanceId: "silent", models: { options: [{ id: "no-text" }] } },
    ];
    const live = (id: string) => id === "silent" ? engine(id, false) : engine(id);
    expect(summaryWritersOnCatalog(catalog, live)).toEqual([summary]);
  });

  it("does not fall back when a chosen model is off the list, refused, or unable to write", () => {
    const offered = [summary];
    const own = { instanceId: "bot-engine", model: "bot-model" };
    expect(titleChoiceForOwner({
      summary, offered: [], summaryRefused: false, summaryCanCall: true, bot: own, botCanCall: true,
    })).toBeNull();
    expect(titleChoiceForOwner({
      summary, offered, summaryRefused: true, summaryCanCall: true, bot: own, botCanCall: true,
    })).toBeNull();
    expect(titleChoiceForOwner({
      summary, offered, summaryRefused: false, summaryCanCall: false, bot: own, botCanCall: true,
    })).toBeNull();
    expect(titleChoiceForOwner({
      summary, offered, summaryRefused: false, summaryCanCall: true, bot: own, botCanCall: true,
    })).toEqual({ ...summary, source: "summary" });
    expect(titleChoiceForOwner({
      summary: null, offered, summaryRefused: false, summaryCanCall: false, bot: own, botCanCall: true,
    })).toEqual({ ...own, source: "bot" });
    expect(titleChoiceForOwner({
      summary: null, offered, summaryRefused: false, summaryCanCall: false, bot: own, botCanCall: false,
    })).toBeNull();
  });

  it("asks the owner's catalog only when a small-task model is chosen", async () => {
    const instancesForViewer = vi.fn(async () => [] as CatalogRow[]);
    const host = hostFor({ instancesForViewer });
    expect(await resolveTitleChoice(host, bot.id)).toEqual({
      instanceId: "bot-engine", model: "bot-model", source: "bot",
    });
    expect(instancesForViewer).not.toHaveBeenCalled();

    host.cfg = { summaryModel: summary };
    host.IDENTITY = { kind: "perspicax" };
    host.effectiveBotOwner = () => "person-ada";
    instancesForViewer.mockResolvedValue([
      { instanceId: "small-engine", models: { options: [{ id: "small-task" }] } },
    ]);
    expect(await resolveTitleChoice(host, bot.id)).toEqual({ ...summary, source: "summary" });
    expect(instancesForViewer).toHaveBeenCalledWith("person-ada");

    host.IDENTITY = { kind: "solo" };
    await resolveTitleChoice(host, bot.id);
    expect(instancesForViewer).toHaveBeenLastCalledWith(null);
  });

  it("leaves the snippet when the chosen model is not one this owner can use", async () => {
    const instancesForViewer = vi.fn(async () => [
      { instanceId: "other-engine", models: { options: [{ id: "other-model" }] } },
    ]);
    const host = hostFor({
      cfg: { summaryModel: summary },
      instancesForViewer,
    });
    expect(await resolveTitleChoice(host, bot.id)).toBeNull();
    expect(instancesForViewer).toHaveBeenCalledTimes(1);

    host.policyModelRefusal = (instance) => instance.instanceId === "small-engine" ? "refused" : undefined;
    instancesForViewer.mockResolvedValue([
      { instanceId: "small-engine", models: { options: [{ id: "small-task" }] } },
    ]);
    expect(await resolveTitleChoice(host, bot.id)).toBeNull();

    instancesForViewer.mockRejectedValue(new Error("catalog down"));
    expect(await resolveTitleChoice(host, bot.id)).toBeNull();
  });

  it("uses the owner writer list when the host already has one", async () => {
    const instancesForViewer = vi.fn(async () => [] as CatalogRow[]);
    const summaryWritersForViewer = vi.fn(async () => [summary]);
    const host = hostFor({
      cfg: { summaryModel: summary },
      instancesForViewer,
      summaryWritersForViewer,
    });
    expect(await resolveTitleChoice(host, bot.id)).toEqual({ ...summary, source: "summary" });
    expect(summaryWritersForViewer).toHaveBeenCalledWith(host, null);
    expect(instancesForViewer).not.toHaveBeenCalled();
  });

  it("books a small-task title on that model and reuses the bot engine otherwise", async () => {
    const host = hostFor({ cfg: { summaryModel: summary } });
    const seen: Array<{ model?: string }> = [];
    const booked = vi.fn(() => async (_prompt: string, options?: { model?: string }) => {
      seen.push({ model: options?.model });
      return "booked";
    });
    const botTitle = vi.fn((_named: TitleBot, instance: LiveEngine) => ({ generateText: instance.generateText }));
    host.bookedOneShot = booked;
    host.botTitleEngine = botTitle;
    const summaryEngine = titleEngineFor(host, bot, { ...summary, source: "summary" });
    await summaryEngine?.generateText?.("Name it");
    expect(booked).toHaveBeenCalledWith(bot, host.registry.get("small-engine"), "title");
    expect(seen).toEqual([{ model: "small-task" }]);

    const botEngine = titleEngineFor(host, bot, { instanceId: "bot-engine", model: "bot-model", source: "bot" });
    expect(botEngine).toEqual({ generateText: host.registry.get("bot-engine")?.generateText });
    expect(botTitle).toHaveBeenCalledWith(bot, host.registry.get("bot-engine"));
  });
});

function hostFor(over: Partial<TitleHost> = {}): TitleHost {
  const engines = new Map<string, LiveEngine>([
    ["bot-engine", engine("bot-engine")],
    ["small-engine", engine("small-engine")],
    ["other-engine", engine("other-engine")],
  ]);
  const host: TitleHost = {
    IDENTITY: { kind: "solo" },
    cfg: {},
    store: {
      bot: (id) => id === bot.id ? bot : undefined,
      taskByThread: () => ({ title: "Plan the picnic" }),
      groupTaskByThread: () => ({ title: "Plan the picnic" }),
      retitleTask: vi.fn(),
      retitleGroupTask: vi.fn(),
    },
    registry: { get: (id) => engines.get(id) },
    instancesForViewer: vi.fn(async () => []),
    effectiveBotOwner: () => "person-ada",
    policyModelRefusal: () => undefined,
    botTitleEngine: (_bot, instance) => ({ generateText: instance.generateText }),
    bookedOneShot: vi.fn(() => async () => "booked"),
    generateThreadTitle: vi.fn(async () => "Picnic plan"),
    personalFeatureOn: () => true,
    llmThreadTitlesEnabled: () => true,
    vaultPrincipalForThread: () => null,
  };
  return { ...host, ...over };
}

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { createSummaryTasks, modelsOnOwnerRows, type SummaryTaskDeps } from "./summary-tasks.ts";

function tasks(over: Partial<SummaryTaskDeps> = {}) {
  const saved: Array<{ owner: string; value: unknown }> = [];
  const calls: Array<{ purpose: string; instanceId: string; model?: string }> = [];
  const base: SummaryTaskDeps = {
    kind: () => "solo",
    installation: () => ({ summaryModel: { instanceId: "paid", model: "nimbus-chat" } }),
    person: () => ({}),
    personOwner: () => null,
    botOwner: () => "person",
    saveInstallation: (value) => { saved.push({ owner: "installation", value }); },
    savePerson: (owner, value) => { saved.push({ owner, value }); },
    offered: () => [{ instanceId: "desk", model: "nimbus-local" }],
    assigned: () => true,
    policyRefusal: () => undefined,
    instance: (instanceId) => instanceId === "paid"
      ? { instanceId, enabled: true, generateText: async () => "paid" }
      : instanceId === "desk"
        ? { instanceId, enabled: true, generateText: async () => "local" }
        : undefined,
    followUpsEnabled: () => true,
    book: (_bot, instance, purpose) => async (_prompt, options) => {
      calls.push({ purpose, instanceId: instance.instanceId, model: options?.model });
      return "Nimbus title";
    },
    replies: () => [{ id: "m1", kind: "text", role: "bot", turnId: "turn-1" }],
    patchReply: () => {},
  };
  return { tasks: createSummaryTasks({ ...base, ...over }), calls, saved };
}

const bot = { modelSelection: { instanceId: "paid", model: "nimbus-chat" } };
const own = { instanceId: "paid", generateText: async () => "own" };

describe("summary tasks", () => {
  it("does not title or draft follow-ups on an account the person did not choose", async () => {
    const { tasks: made, calls } = tasks();
    const engine = made.botTitleEngine(bot, own);
    expect(await engine.generateText!("name this")).toBe("");
    expect(calls).toEqual([]);
    const patched: unknown[] = [];
    const refused = tasks({ patchReply: (_thread, _id, patch) => { patched.push(patch); } });
    await refused.tasks.draftSummaryFollowUps(bot, "thread-1", "The reply is ready.");
    expect(patched).toEqual([]);
    expect(refused.calls).toEqual([]);
    expect(made.route.refusal("installation", { instanceId: "paid", model: "nimbus-chat" })).toBe("Choose a model from the provider list.");
  });

  it("titles and drafts follow-ups with the chosen local model", async () => {
    const patched: unknown[] = [];
    const { tasks: made, calls } = tasks({
      installation: () => ({ summaryModel: { instanceId: "desk", model: "nimbus-local" } }),
      patchReply: (_thread, id, patch) => { patched.push({ id, patch }); },
    });
    const engine = made.botTitleEngine(bot, own);
    expect(await engine.generateText!("name this")).toBe("Nimbus title");
    expect(calls).toEqual([{ purpose: "title", instanceId: "desk", model: "nimbus-local" }]);
    await made.draftSummaryFollowUps(bot, "thread-1", "The reply is ready.\nAsk one more thing.");
    expect(calls.map((call) => call.purpose)).toContain("follow-up");
    expect(calls.every((call) => call.instanceId === "desk")).toBe(true);
    expect(made.route.refusal("installation", { instanceId: "desk", model: "nimbus-local" })).toBeNull();
  });

  it("keeps titles on the bot's own engine when no summary model is chosen", async () => {
    const { tasks: made, calls } = tasks({ installation: () => ({}) });
    const engine = made.botTitleEngine(bot, own);
    expect(await engine.generateText!("name this")).toBe("Nimbus title");
    expect(calls).toEqual([{ purpose: "title", instanceId: "paid", model: "nimbus-chat" }]);
  });

  it("gives the runtime subscriber the summary follow-up writer", () => {
    const source = readFileSync(new URL("../index.ts", import.meta.url), "utf8");
    const start = source.indexOf("installMainRuntimeEventSubscriber(bus, () => ({");
    expect(start).toBeGreaterThan(-1);
    expect(source.slice(start, start + 800)).toContain("get draftSummaryFollowUps()");
    expect(source).toContain("summaryRefusal: (choice, bot) => summaryTasks.writerRefusal(choice, bot)");
    expect(source).toContain("offered: (owner) => modelsOnOwnerRows(getLeafHost(), owner)");
  });

  it("does not save a listed engine that cannot write", () => {
    const host = catalogHost({
      write: (instanceId: string) => instanceId !== "desk",
    });
    const writers = modelsOnOwnerRows(host, null);
    expect(writers).not.toContainEqual({ instanceId: "desk", model: "nimbus-local" });
    const { tasks: made, saved } = tasks({
      offered: () => writers,
      instance: (instanceId) => ({ instanceId, enabled: true }),
    });
    const choice = { instanceId: "desk", model: "nimbus-local" };
    expect(made.route.refusal("installation", choice)).toBe("This model cannot write a summary.");
    made.route.save("installation", choice);
    expect(saved).toEqual([]);
  });

  it("checks the save and the use against that owner's rows", async () => {
    const seen: Array<string | null> = [];
    const { tasks: made, calls, saved } = tasks({
      kind: () => "perspicax",
      personOwner: () => "ada",
      botOwner: () => "ada",
      person: () => ({ summaryModel: { instanceId: "paid", model: "nimbus-chat" } }),
      offered: (owner) => {
        seen.push(owner);
        return owner === "ada"
          ? [{ instanceId: "desk", model: "nimbus-local" }]
          : [{ instanceId: "paid", model: "nimbus-chat" }, { instanceId: "desk", model: "nimbus-local" }];
      },
      instance: (instanceId) => ({ instanceId, enabled: true, generateText: async () => "ready" }),
    });
    const ada = { ...bot, ownerUserId: "ada" };
    expect(await made.botTitleEngine(ada, own).generateText!("name this")).toBe("");
    expect(calls).toEqual([]);
    expect(seen).toContain("ada");
    const hidden = { instanceId: "paid", model: "nimbus-chat" };
    const listed = { instanceId: "desk", model: "nimbus-local" };
    expect(made.route.refusal("ada", hidden)).toBe("Choose a model from the provider list.");
    expect(made.route.refusal("ada", listed)).toBeNull();
    made.route.save("ada", hidden);
    made.route.save("ada", listed);
    expect(saved).toEqual([{ owner: "ada", value: listed }]);
  });
});

function catalogHost(options: { write?: (instanceId: string) => boolean; overlay?: boolean; refused?: boolean } = {}) {
  const write = options.write ?? (() => true);
  return {
    IDENTITY: { kind: "perspicax" },
    cfg: { openaiCompatServers: [], instances: {} },
    personalProviderInstances: { visible: () => true, get: () => undefined },
    compatServerOwner: () => undefined,
    compatServerVisible: () => true,
    refusedModelsFor: (_person: string | null, instanceId: string) => options.refused && instanceId === "paid" ? new Set(["nimbus-refused"]) : new Set<string>(),
    desktopLocalModels: {
      overlay: (instances: Array<{ instanceId: string; models?: { default?: string; options?: Array<{ id: string }> } }>) => instances.map((instance) => {
        if (!options.overlay || instance.instanceId !== "desk") return instance;
        const models = instance.models ?? { options: [] };
        return { ...instance, models: { ...models, options: [...(models.options ?? []), { id: "desk::nimbus-local" }] } };
      }),
    },
    registry: {
      instances: () => [
        { instanceId: "paid", models: { default: "nimbus-chat", options: [{ id: "nimbus-chat" }, { id: "nimbus-refused" }] } },
        { instanceId: "desk", models: { default: "nimbus-base", options: [{ id: "nimbus-local" }] } },
      ],
      get: (instanceId: string) => ({ instanceId, enabled: true, ...(write(instanceId) ? { generateText: async () => "ok" } : {}) }),
    },
  };
}

describe("models on the owner's visible rows", () => {
  it("leaves out a private server the owner does not see", () => {
    const host = {
      IDENTITY: { kind: "perspicax" },
      cfg: { openaiCompatServers: [], instances: {} },
      personalProviderInstances: { visible: () => true, get: () => undefined },
      compatServerOwner: (_servers: unknown, id: string) => id === "compat-personal" ? "ada" : undefined,
      compatServerVisible: (owner: string | undefined, viewer: { principalId: string }) => !owner || owner === viewer.principalId,
      registry: {
        instances: () => [
          { instanceId: "compat-personal", models: { options: [{ id: "nimbus-private" }] } },
          { instanceId: "compat-shared", models: { options: [{ id: "nimbus-shared" }] } },
        ],
      },
    };
    expect(modelsOnOwnerRows(host, "ada")).toEqual([
      { instanceId: "compat-personal", model: "nimbus-private" },
      { instanceId: "compat-shared", model: "nimbus-shared" },
    ]);
    expect(modelsOnOwnerRows(host, "colleague")).toEqual([
      { instanceId: "compat-shared", model: "nimbus-shared" },
    ]);
  });

  it("offers and saves a local overlay model, and leaves a refused model out of that same list", () => {
    const host = catalogHost({ overlay: true, refused: true });
    const writers = modelsOnOwnerRows(host, "ada");
    const overlay = { instanceId: "desk", model: "desk::nimbus-local" };
    const refused = { instanceId: "paid", model: "nimbus-refused" };
    expect(writers).toContainEqual(overlay);
    expect(writers).not.toContainEqual(refused);
    const { tasks: made, saved } = tasks({
      kind: () => "perspicax",
      offered: () => writers,
      instance: (instanceId) => ({ instanceId, enabled: true, generateText: async () => "ok" }),
    });
    expect(made.route.refusal("ada", overlay)).toBeNull();
    expect(made.route.refusal("ada", refused)).toBe("Choose a model from the provider list.");
    made.route.save("ada", overlay);
    made.route.save("ada", refused);
    expect(saved).toEqual([{ owner: "ada", value: overlay }]);
  });
});

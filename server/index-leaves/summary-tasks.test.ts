import { hostSource } from "../testing/host-source.ts";
import { describe, expect, it } from "vitest";

import { createInstancesForViewer, summaryWritersForViewer } from "./instancesForViewer.ts";
import { createSummaryTasks, type SummaryTaskDeps } from "./summary-tasks.ts";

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
    // Sender opt-in now travels with the prompt, outside the writer fixture.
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
    expect(await made.route.refusal("installation", { instanceId: "paid", model: "nimbus-chat" })).toBe("Choose a model from the provider list.");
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
    expect(await made.route.refusal("installation", { instanceId: "desk", model: "nimbus-local" })).toBeNull();
  });

  it("leaves picture asks out of the summary draft on an engine that takes none", async () => {
    const patched: Array<{ id: string; patch: { followUpSuggestions: string[] } }> = [];
    const { tasks: made } = tasks({
      installation: () => ({ summaryModel: { instanceId: "desk", model: "nimbus-local" } }),
      instance: (instanceId) => instanceId === "desk"
        ? { instanceId, enabled: true, adapter: { capabilities: { images: false } }, generateText: async () => "local" }
        : { instanceId, enabled: true, generateText: async () => "paid" },
      book: (_bot, _instance, purpose) => async () => purpose === "follow-up" ? "Summarise the ticket\nWhat is in this screenshot?" : "Nimbus title",
      patchReply: (_thread, id, patch) => { patched.push({ id, patch }); },
    });
    await made.draftSummaryFollowUps(bot, "thread-1", "The reply is ready.", "turn-1");
    expect(patched).toEqual([{ id: "m1", patch: { followUpSuggestions: ["Summarise the ticket"] } }]);
  });

  it("keeps titles on the bot's own engine when no summary model is chosen", async () => {
    const { tasks: made, calls } = tasks({ installation: () => ({}) });
    const engine = made.botTitleEngine(bot, own);
    expect(await engine.generateText!("name this")).toBe("Nimbus title");
    expect(calls).toEqual([{ purpose: "title", instanceId: "paid", model: "nimbus-chat" }]);
  });

  it("gives the runtime subscriber the summary follow-up writer", () => {
    const source = hostSource("events-wiring.ts");
    const start = source.indexOf("installMainRuntimeEventSubscriber(bus, () => ({");
    expect(start).toBeGreaterThan(-1);
    const end = source.indexOf("\n  }));", start);
    expect(end).toBeGreaterThan(start);
    expect(source.slice(start, end)).toContain("get draftSummaryFollowUps()");
    expect(hostSource("automation-wiring.ts")).toContain("summaryRefusal: (choice, bot) => summaryTasks.writerRefusal(choice, bot)");
    expect(hostSource("workspace-wiring.ts")).toContain("offered: (owner) => summaryWritersForViewer(getLeafHost(), owner)");
  });

  it("does not save a listed engine that cannot write", async () => {
    const host = catalogHost({
      write: (instanceId: string) => instanceId !== "desk",
    });
    const writers = await summaryWritersForViewer(host, null);
    expect(writers).not.toContainEqual({ instanceId: "desk", model: "nimbus-local" });
    const { tasks: made, saved } = tasks({
      offered: () => writers,
      instance: (instanceId) => ({ instanceId, enabled: true }),
    });
    const choice = { instanceId: "desk", model: "nimbus-local" };
    expect(await made.route.refusal("installation", choice)).toBe("This model cannot write a summary.");
    await made.route.save("installation", choice);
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
    expect(await made.route.refusal("ada", hidden)).toBe("Choose a model from the provider list.");
    expect(await made.route.refusal("ada", listed)).toBeNull();
    await made.route.save("ada", hidden);
    await made.route.save("ada", listed);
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
  it("leaves out a private server the owner does not see", async () => {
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
    expect(await summaryWritersForViewer(host, "ada")).toEqual([
      { instanceId: "compat-personal", model: "nimbus-private" },
      { instanceId: "compat-shared", model: "nimbus-shared" },
    ]);
    expect(await summaryWritersForViewer(host, "colleague")).toEqual([
      { instanceId: "compat-shared", model: "nimbus-shared" },
    ]);
  });

  it("offers and saves a local overlay model, and leaves a refused model out of that same list", async () => {
    const host = catalogHost({ overlay: true, refused: true });
    const writers = await summaryWritersForViewer(host, "ada");
    const overlay = { instanceId: "desk", model: "desk::nimbus-local" };
    const refused = { instanceId: "paid", model: "nimbus-refused" };
    expect(writers).toContainEqual(overlay);
    expect(writers).not.toContainEqual(refused);
    const { tasks: made, saved } = tasks({
      kind: () => "perspicax",
      offered: () => writers,
      instance: (instanceId) => ({ instanceId, enabled: true, generateText: async () => "ok" }),
    });
    expect(await made.route.refusal("ada", overlay)).toBeNull();
    expect(await made.route.refusal("ada", refused)).toBe("Choose a model from the provider list.");
    await made.route.save("ada", overlay);
    await made.route.save("ada", refused);
    expect(saved).toEqual([{ owner: "ada", value: overlay }]);
  });
});

function modelsOnRows(rows: readonly { instanceId: string; canWrite?: boolean; models?: { options?: ReadonlyArray<{ id?: string }> } }[]) {
  const out: Array<{ instanceId: string; model: string }> = [];
  for (const row of rows) {
    if (row.canWrite === false) continue;
    for (const option of row.models?.options ?? []) {
      if (typeof option?.id === "string" && option.id) out.push({ instanceId: row.instanceId, model: option.id });
    }
  }
  return out;
}

// The viewer list, the save and the run must agree, including a model that
// exists only on the viewer's own account and a chat-only engine.
describe("one summary writer list for the viewer, the save and the run", () => {
  function hostFor(personModels: (person: string | null, instances: Array<{ instanceId: string; models: { default: string; options: Array<{ id: string }> } }>) => typeof instances) {
    const described = [
      { instanceId: "paid", models: { default: "nimbus-default", options: [{ id: "nimbus-default" }] } },
      { instanceId: "pictures", models: { default: "nimbus-image", options: [{ id: "nimbus-image" }] } },
      { instanceId: "desk", models: { default: "nimbus-local", options: [{ id: "nimbus-local" }] } },
    ];
    return {
      IDENTITY: { kind: "perspicax" },
      cfg: { openaiCompatServers: [], instances: {} },
      providerAccountOwner: () => null,
      personalProviderInstances: { visible: () => true, get: () => undefined },
      compatServerOwner: () => undefined,
      compatServerVisible: () => true,
      refusedModelsFor: () => new Set<string>(),
      describeInstances: async () => described.map((row) => ({ ...row, models: { ...row.models, options: [...row.models.options] } })),
      viewerAccountModels: async (person: string | null, instances: typeof described) => personModels(person, instances),
      piModelServersForViewer: async () => [],
      registry: {
        instances: () => described,
        get: (instanceId: string) => ({
          instanceId,
          enabled: true,
          ...(instanceId === "pictures" ? {} : { generateText: async () => "ok" }),
        }),
      },
    };
  }

  const personal = (person: string | null, instances: Array<{ instanceId: string; models: { default: string; options: Array<{ id: string }> } }>) => {
    if (person !== "ada") return instances;
    return instances.map((instance) => instance.instanceId === "paid"
      ? { ...instance, models: { default: "nimbus-personal", options: [{ id: "nimbus-personal" }] } }
      : instance);
  };

  async function agreed(person: string) {
    const host = hostFor(personal);
    const listed = modelsOnRows(await createInstancesForViewer(() => host)(person));
    const writers = await summaryWritersForViewer(host, person);
    const chosen = { current: writers[0] ?? { instanceId: "paid", model: "nimbus-default" } };
    const calls: Array<{ instanceId: string; model?: string }> = [];
    const saved: Array<{ owner: string; value: unknown }> = [];
    const made = createSummaryTasks({
      kind: () => "perspicax",
      installation: () => ({}),
      person: () => ({ summaryModel: chosen.current }),
      personOwner: () => person,
      botOwner: () => person,
      saveInstallation: () => {},
      savePerson: (owner, value) => { saved.push({ owner, value }); },
      offered: (owner) => summaryWritersForViewer(host, owner),
      assigned: () => true,
      policyRefusal: () => undefined,
      instance: (instanceId) => host.registry.get(instanceId),
      book: (_bot, instance, _purpose) => async (_prompt, options) => {
        calls.push({ instanceId: instance.instanceId, model: options?.model });
        return "Nimbus title";
      },
      replies: () => [{ id: "m1", kind: "text", role: "bot" }],
      patchReply: () => {},
    });
    const candidates = [
      { instanceId: "paid", model: "nimbus-personal" },
      { instanceId: "paid", model: "nimbus-default" },
      { instanceId: "pictures", model: "nimbus-image" },
      { instanceId: "desk", model: "nimbus-local" },
    ];
    const kept: typeof candidates = [];
    const ran: typeof candidates = [];
    for (const choice of candidates) {
      saved.length = 0;
      await made.route.save(person, choice);
      if (saved.length) kept.push(choice);
      chosen.current = choice;
      calls.length = 0;
      await made.botTitleEngine({ modelSelection: { instanceId: "paid", model: "nimbus-default" }, ownerUserId: person }, { instanceId: "paid", generateText: async () => "own" }).generateText!("go");
      if (calls.length) ran.push(choice);
    }
    expect(listed).toEqual(writers);
    expect(kept).toEqual(writers);
    expect(ran).toEqual(writers);
    const pictures = (await createInstancesForViewer(() => host)(person)).find((row: { instanceId: string }) => row.instanceId === "pictures");
    expect(pictures.canWrite).toBe(false);
  }

  it("offers, saves and runs the viewer's own account model, and skips a chat-only engine", async () => {
    await agreed("ada");
    expect(await summaryWritersForViewer(hostFor(personal), "ada")).toEqual([
      { instanceId: "paid", model: "nimbus-personal" },
      { instanceId: "desk", model: "nimbus-local" },
    ]);
    await agreed("colleague");
    expect(await summaryWritersForViewer(hostFor(personal), "colleague")).toEqual([
      { instanceId: "paid", model: "nimbus-default" },
      { instanceId: "desk", model: "nimbus-local" },
    ]);
  });
});

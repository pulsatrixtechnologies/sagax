import { beforeEach, describe, expect, it, vi } from "vitest";

import type { MyEngine } from "@/lib/perspicax-org";
import type { InstanceInfo } from "@/state/store";
import { HEALTH_TTL_MS, engineRuns, keptForComputerModels, modelUsable, refreshModelHealth, resetModelHealthClock, signInRequired, startingModel, usableModels } from "./model-health";

const solo = { orgMode: false };
const engine = (instanceId: string, extra: Partial<InstanceInfo> = {}, snapshot: Partial<InstanceInfo["snapshot"]> = {}): InstanceInfo => ({
  instanceId, driverKind: "openaiCompat", displayName: instanceId, access: "api",
  snapshot: { state: "available", authenticated: true, ...snapshot },
  models: { default: `${instanceId}-big`, options: [{ id: `${instanceId}-big`, label: "Big" }, { id: `${instanceId}-small`, label: "Small" }] },
  ...extra,
});

describe("which models can run a turn", () => {
  it("needs the engine installed, allowed and paid for", () => {
    expect(modelUsable(engine("claude"), "claude-big", solo)).toBe(true);
    // no saved API key, no sign-in
    expect(modelUsable(engine("claude", {}, { authenticated: false }), "claude-big", solo)).toBe(false);
    // not installed
    expect(modelUsable(engine("claude", {}, { state: "unavailable" }), "claude-big", solo)).toBe(false);
    // blocked by the organization's desktop policy
    expect(engineRuns(engine("claude", { policy: { organizationName: "Acme", reason: "no" } }), solo)).toBe(false);
    // a model the engine does not offer
    expect(modelUsable(engine("claude"), "gone", solo)).toBe(false);
  });

  // #5935: a local OpenAI-format server that stopped answering keeps its
  // last catalog; the picker treats it as not responding until /models works.
  it("treats an unreachable model list as not responding", () => {
    const down = engine("demo-server", {
      models: { default: "demo-fast", issue: "unreachable", options: [{ id: "demo-fast", label: "Demo Fast" }] },
    });
    expect(engineRuns(down, solo)).toBe(false);
    expect(modelUsable(down, "demo-fast", solo)).toBe(false);
    const kept = engine("demo-kept", {
      models: { default: "demo-fast", issue: "unreachable", kept: "last", options: [{ id: "demo-fast", label: "Demo Fast" }] },
    });
    expect(engineRuns(kept, solo)).toBe(true);
    expect(modelUsable(kept, "demo-fast", solo)).toBe(true);
  });

  it("keeps a signed-out engine's local models and drops the ones it cannot run", () => {
    const grok = engine("grok", {
      driverKind: "grokAgent",
      models: { default: "grok-4.7", options: [
        { id: "grok-4.7", label: "Grok 4.7" },
        { id: "demoloop::demo-chat", label: "Demo server: Demo Chat", custom: true, local: true },
      ] },
    }, { authenticated: false });
    expect(modelUsable(grok, "grok-4.7", solo)).toBe(false);
    expect(modelUsable(grok, "demoloop::demo-chat", solo)).toBe(true);
    const gemini = engine("gemini", { driverKind: "geminiAgent", models: { default: "gemini-pro", options: [
      { id: "gemini-pro", label: "Gemini Pro" },
      { id: "demoloop::demo-chat", label: "Demo server: Demo Chat", custom: true, local: true },
    ] } });
    // Gemini keeps its own endpoint: it cannot run a local model
    expect(modelUsable(gemini, "demoloop::demo-chat", solo)).toBe(false);
  });

  // #7202: a qualified Codex cloud extra still needs the engine's sign-in.
  it("requires sign-in for a qualified cloud catalog extra", () => {
    const modelId = "azure::demo-azure-chat";
    const codex = engine("codex", {
      driverKind: "codex", access: "subscription",
      models: { default: modelId, options: [{ id: modelId, label: "Demo Azure Chat", custom: true }] },
    }, { authenticated: false });
    expect(modelUsable(codex, modelId, solo)).toBe(false);
    expect(modelUsable({ ...codex, snapshot: { ...codex.snapshot, authenticated: true } }, modelId, solo)).toBe(true);
  });

  it("keeps an API endpoint's manual models while hiding the organization's loopback rows", () => {
    const models = { default: "deployment", options: [{ id: "deployment", label: "Deployment", custom: true }] };
    expect(modelUsable(engine("compat-lab", { models }), "deployment", { orgMode: true })).toBe(true);
    expect(modelUsable(engine("ollama", { models, access: "custom" }), "deployment", { orgMode: true })).toBe(false);
  });

  it("asks the person's engines on an organization server", () => {
    const facts = (instanceId: string, myTurns: MyEngine["myTurns"]) => ({ instanceId, driver: "x", displayName: instanceId, installed: true,
      subscription: { supported: true, signedIn: false }, myKey: false, orgKey: false, myTurns }) as unknown as MyEngine;
    const org = { orgMode: true, myEngines: [facts("claude", "org-key"), facts("codex", "none")] };
    expect(modelUsable(engine("claude", {}, { authenticated: false }), "claude-big", org)).toBe(true);
    expect(modelUsable(engine("codex"), "codex-big", org)).toBe(false);
    expect(usableModels([engine("claude"), engine("codex")], org).map((entry) => entry.modelId)).toEqual(["claude-big", "claude-small"]);
  });
});

// [M-20261215-007] a model of the person's own computer runs on no account
// of theirs: an engine they have no account on still runs it, never its own
// cloud models, and never a model it cannot run.
describe("the person's computer models on an engine they have no account on [M-20261215-007]", () => {
  const desk = "deskabc123::demo-local-35b";
  const facts = (instanceId: string) => ({ instanceId, driver: "x", displayName: instanceId, installed: true,
    subscription: { supported: true, signedIn: false }, myKey: false, orgKey: false, myTurns: "none" }) as unknown as MyEngine;
  const carrier = (driverKind: string, snapshot: Partial<InstanceInfo["snapshot"]> = {}) => engine("carrier", {
    driverKind, access: "subscription",
    models: { default: "carrier-big", options: [{ id: "carrier-big", label: "Big" }, { id: desk, label: "Demo Local", custom: true, local: true }] },
  }, { authenticated: false, ...snapshot });
  const org = { orgMode: true, myEngines: [facts("carrier")] };

  it("runs the computer's model, not the engine's cloud one, nor on an engine that cannot run it", () => {
    expect(engineRuns(carrier("grokAgent"), org)).toBe(false);
    expect(modelUsable(carrier("grokAgent"), desk, org)).toBe(true);
    expect(modelUsable(carrier("grokAgent"), "carrier-big", org)).toBe(false);
    expect(keptForComputerModels(carrier("codex"), org)).toBe(true);
    // never on an engine that cannot run it or is not installed
    expect(modelUsable(carrier("openai-compat"), desk, org)).toBe(false);
    expect(keptForComputerModels(carrier("openai-compat"), org)).toBe(false);
    expect(modelUsable(carrier("grokAgent", { state: "unavailable" }), desk, org)).toBe(false);
  });
});

describe("the model a new bot starts on", () => {
  const configured = { instanceId: "claude", model: "claude-big" };

  it("keeps the configured default when it works", () => {
    expect(startingModel(configured, [engine("claude"), engine("grok")], solo)).toEqual({ kind: "default", selection: configured });
  });

  it("starts on Auto, on a model that works, when the default does not", () => {
    const instances = [engine("claude", {}, { authenticated: false }), engine("grok")];
    expect(startingModel(configured, instances, solo)).toEqual({ kind: "auto", selection: { instanceId: "grok", model: "grok-big", auto: true } });
    expect(startingModel(configured, instances, { ...solo, autoOffered: false })).toEqual({ kind: "first", selection: { instanceId: "grok", model: "grok-big" } });
  });

  it("keeps Auto when the resolved default is Auto and its engine works (the new-bot default)", () => {
    // The server hands a new bot its default on Auto (autoNewBotSelection); the
    // engine works, so the bot opens on Auto rather than pinned to one model.
    const auto = { instanceId: "claude", model: "claude-big", auto: true as const };
    expect(startingModel(auto, [engine("claude"), engine("grok")], solo)).toEqual({ kind: "default", selection: auto });
  });

  it("leaves an explicit pin pinned: an advanced default is never forced to Auto", () => {
    // A template that pins a model carries no auto flag; it stays pinned.
    expect(startingModel(configured, [engine("claude"), engine("grok")], solo)).toEqual({ kind: "default", selection: configured });
  });

  it("says none works and keeps the default", () => {
    const instances = [engine("claude", {}, { authenticated: false }), engine("grok", {}, { state: "unavailable" })];
    expect(startingModel(configured, instances, solo)).toEqual({ kind: "none", selection: configured });
  });

  // #6256: automatic selection uses the reported default and never a local row.
  it("uses the reported default and keeps local models out of automatic selection", () => {
    const mixed = engine("compat", {
      models: {
        default: "demo-local",
        options: [
          { id: "demo-local", label: "Demo local", localNetwork: true },
          { id: "cloud-reported", label: "Cloud" },
        ],
      },
    });
    expect(startingModel({ instanceId: "gone", model: "gone" }, [mixed], solo)).toEqual({
      kind: "auto",
      selection: { instanceId: "compat", model: "cloud-reported", auto: true },
    });
    const reported = engine("vendor", {
      models: {
        default: "cloud-reported",
        options: [
          { id: "demo-local", label: "Demo local", localNetwork: true },
          { id: "cloud-other", label: "Other" },
          { id: "cloud-reported", label: "Cloud" },
        ],
      },
    });
    expect(startingModel({ instanceId: "gone", model: "gone" }, [reported], solo).selection.model).toBe("cloud-reported");
    const onlyLocal = engine("box", {
      models: { default: "box-local", options: [{ id: "box-local", label: "Box", localNetwork: true }] },
    });
    expect(startingModel({ instanceId: "gone", model: "gone" }, [onlyLocal], solo)).toEqual({
      kind: "none",
      selection: { instanceId: "gone", model: "gone" },
    });
  });
});

describe("the background check", () => {
  beforeEach(() => resetModelHealthClock());

  it("asks the server at most once per TTL, however many forms open", async () => {
    const refresh = vi.fn(() => Promise.resolve());
    const start = 1_000_000;
    for (let at = 0; at < 10; at++) refreshModelHealth(refresh, start + at * 1_000);
    expect(refresh).toHaveBeenCalledTimes(1);
    await refreshModelHealth(refresh, start + HEALTH_TTL_MS + 1);
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it("swallows a failed check: the list on hand stays", async () => {
    await expect(refreshModelHealth(() => Promise.reject(new Error("offline")), 10 * HEALTH_TTL_MS)).resolves.toBeUndefined();
  });
});

// M-20261129-085: the Models page said "Sign-in required" for Claude and
// OpenAI while the person's three Claude accounts were connected: it read the
// server's own sign-in, which serves no turn on an organization server.
describe("sign-in required, one source (M-20261129-085)", () => {
  const account = (instanceId: string, signedIn: boolean): MyEngine => ({
    instanceId, driver: "claudeAgent", displayName: instanceId, installed: true,
    subscription: { supported: true, signedIn }, myKey: false, orgKey: false, myTurns: signedIn ? "subscription" : "none",
  });
  const claude = (instanceId: string) => engine(instanceId, { driverKind: "claudeAgent", access: "subscription" }, { authenticated: false });
  const three = [claude("claude"), claude("claude-2"), claude("claude-3")];

  it("three connected accounts, the server's own sign-in missing: nothing asks for a sign-in and Auto starts on Claude", () => {
    const context = { orgMode: true, myEngines: three.map((instance) => account(instance.instanceId, true)) };
    expect(three.map((instance) => signInRequired(instance, context))).toEqual([false, false, false]);
    expect(usableModels(three, context).map((row) => row.instance.instanceId)).toContain("claude");
    expect(startingModel({ instanceId: "gone", model: "gone" }, three, context)).toEqual({ kind: "auto", selection: { instanceId: "claude", model: "claude-big", auto: true } });
  });

  it("no connected account: every one asks for a sign-in, and none is usable", () => {
    const context = { orgMode: true, myEngines: three.map((instance) => account(instance.instanceId, false)) };
    expect(three.map((instance) => signInRequired(instance, context))).toEqual([true, true, true]);
    expect(usableModels(three, context)).toEqual([]);
  });

  it("an expired sign-in asks again; a key of theirs or the organization's does not", () => {
    const expired: MyEngine = { ...account("claude", true), subscription: { supported: true, signedIn: true, expired: true }, myTurns: "expired" };
    expect(signInRequired(three[0], { orgMode: true, myEngines: [expired] })).toBe(true);
    expect(signInRequired(three[0], { orgMode: true, myEngines: [{ ...account("claude", false), orgKey: true, myTurns: "org-key" }] })).toBe(false);
  });

  it("makes no claim while the person's engines load, and reads the engine itself on a solo server", () => {
    expect(signInRequired(three[0], { orgMode: true, myEngines: null })).toBe(false);
    expect(signInRequired(three[0], solo)).toBe(true);
    expect(signInRequired(engine("claude"), solo)).toBe(false);
  });
});

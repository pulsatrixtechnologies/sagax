import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

import { DATA_DIR, ensureDirs } from "../../config.ts";
import type { ModelCatalog } from "../../contracts.ts";
import { removeTempDir } from "../../testing/cleanup.ts";
import { recordEvents } from "../../testing/events.ts";
import { writeStartupModelCache } from "../../models/startup-model-catalog.ts";
import { parseDroidHelpModels } from "./droid-catalog.ts";
import { DroidAgentDriver } from "./droid.ts";

const FAKE_CLI = fileURLToPath(new URL("../../testing/fake-acp-cli.ts", import.meta.url));

// The shape of `droid exec --help`, with made-up models.
const HELP = `Usage: droid exec [options] [prompt]

Options:
  -m, --model <id>            Model ID to use (default: tern-large)
  -r, --reasoning-effort <level>  Reasoning effort (defaults per model)

Available Models:
  auto                         Auto Model
  tern-large                   Tern Large (default)
  tern-small                   Tern Small
  heron-2.5-quick              Heron 2.5 Quick
  plover-m1.4                  Plover M1.4 [Deprecated]

Model details:
  - Auto Model: supports reasoning: No; supported: [none]; default: none
  - Tern Large: supports reasoning: Yes; supported: [low, medium, high, xhigh, max]; default: medium
  - Tern Small: supports reasoning: Yes; supported: [off, low, medium, high, xhigh, max]; default: high
  - Heron 2.5 Quick: supports reasoning: Yes; supported: [minimal, low, medium, high]; default: high
  - Plover M1.4 [Deprecated]: supports reasoning: Yes; supported: [high]; default: high

  Any model flag (-m/--model, --spec-model) also accepts a
`;

const levels = (...ids: string[]) =>
  ids.map((id) => ({ id, label: id === "xhigh" ? "Extra high" : `${id[0]!.toUpperCase()}${id.slice(1)}` }));

// upstream #8630: the model menu showed a short written list, so a model the
// installed CLI offers, and each model's own reasoning levels, could be missing.
describe("droid built-in catalog", () => {
  const temps: string[] = [];
  const scratch = (prefix: string) => {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    temps.push(dir);
    return dir;
  };
  afterEach(async () => {
    delete process.env.FAKE_ACP_DUMP;
    delete process.env.FAKE_ACP_MODELS;
    delete process.env.FAKE_ACP_VARIANTS;
    delete process.env.FAKE_ACP_SESSION_MODELS;
    await Promise.all(temps.splice(0).map(removeTempDir));
  });

  it("lists every model the help names, with its own effort levels", () => {
    expect(parseDroidHelpModels(HELP)).toEqual({
      default: "tern-large",
      options: [
        { id: "auto", label: "Auto Model" },
        { id: "tern-large", label: "Tern Large", variants: levels("low", "medium", "high", "xhigh", "max") },
        { id: "tern-small", label: "Tern Small", variants: levels("off", "low", "medium", "high", "xhigh", "max") },
        { id: "heron-2.5-quick", label: "Heron 2.5 Quick", variants: levels("minimal", "low", "medium", "high") },
        { id: "plover-m1.4", label: "Plover M1.4 [Deprecated]", variants: levels("high") },
      ],
    });
  });

  it("has no catalog for help without a model list", () => {
    expect(parseDroidHelpModels("Usage: droid exec [options] [prompt]\n")).toBeNull();
    expect(parseDroidHelpModels("")).toBeNull();
  });

  it("offers the installed CLI's catalog, the person's own models first", async () => {
    ensureDirs();
    chmodSync(FAKE_CLI, 0o755);
    const home = scratch("droid-catalog-");
    writeFileSync(join(home, "help.txt"), HELP);
    mkdirSync(join(home, ".factory"));
    writeFileSync(
      join(home, ".factory", "settings.json"),
      JSON.stringify({ customModels: [{ id: "custom:Own-0", displayName: "Own" }] }),
    );
    const instance = await DroidAgentDriver.create({
      instanceId: "droid-cli-catalog",
      displayName: undefined,
      environment: { HOME: home, USERPROFILE: home, FAKE_DROID_HELP: join(home, "help.txt") },
      enabled: true,
      config: { cli: FAKE_CLI, fullAuto: false },
    });
    try {
      await instance.startupModelRefresh;
      expect(instance.models.options.map((option) => option.id)).toEqual([
        "custom:Own-0", "auto", "tern-large", "tern-small", "heron-2.5-quick", "plover-m1.4",
      ]);
      expect(instance.models.default).toBe("custom:Own-0");
      expect(instance.models.options.find((option) => option.id === "tern-small")?.variants?.map((variant) => variant.id))
        .toEqual(["off", "low", "medium", "high", "xhigh", "max"]);
      expect(instance.adapter.capabilities.modelVariants).toBe(true);
    } finally {
      await instance.dispose();
    }
  });

  // #8936: a later start serves the saved list while discovery is pending,
  // but custom models, favourites and the default are plain settings.json
  // reads: the first list must already show them.
  it("the first read shows settings.json custom models, favourites and default while discovery is pending", async () => {
    ensureDirs();
    chmodSync(FAKE_CLI, 0o755);
    const home = scratch("droid-stale-");
    writeFileSync(join(home, "help.txt"), HELP);
    mkdirSync(join(home, ".factory"));
    writeFileSync(
      join(home, ".factory", "settings.json"),
      JSON.stringify({
        customModels: [{ id: "custom:New-0", displayName: "New" }],
        modelFavorites: ["custom:New-0"],
        sessionDefaultSettings: { model: "custom:New-0" },
      }),
    );
    const saved: ModelCatalog = {
      default: "tern-small",
      options: [
        { id: "tern-small", label: "Tern Small" },
        { id: "tern-large", label: "Tern Large" },
      ],
    };
    writeStartupModelCache("droid-stale", saved);
    writeFileSync(join(DATA_DIR, "bots.json"), JSON.stringify([{ id: "bot-1" }]));
    const instance = await DroidAgentDriver.create({
      instanceId: "droid-stale",
      displayName: undefined,
      environment: { HOME: home, USERPROFILE: home, FAKE_DROID_HELP: join(home, "help.txt") },
      enabled: true,
      config: { cli: FAKE_CLI, fullAuto: false },
    });
    try {
      expect(instance.models.options.map((option) => option.id)).toEqual([
        "custom:New-0", "tern-small", "tern-large",
      ]);
      expect(instance.models.default).toBe("custom:New-0");
      await instance.startupModelRefresh;
      expect(instance.models.options.map((option) => option.id)).toContain("auto");
      expect(instance.models.default).toBe("custom:New-0");
    } finally {
      await instance.dispose();
      rmSync(join(DATA_DIR, "bots.json"), { force: true });
      rmSync(join(DATA_DIR, "providers", "engine-models", "droid-stale.json"), { force: true });
    }
  });

  it("keeps the written list and the person's own models when the CLI cannot answer its help", async () => {
    ensureDirs();
    const home = scratch("droid-nocli-");
    mkdirSync(join(home, ".factory"));
    writeFileSync(
      join(home, ".factory", "settings.json"),
      JSON.stringify({ customModels: [{ id: "custom:Own-0", displayName: "Own" }] }),
    );
    const instance = await DroidAgentDriver.create({
      instanceId: "droid-no-cli",
      displayName: undefined,
      environment: { HOME: home, USERPROFILE: home },
      enabled: true,
      config: { cli: join(home, "missing-droid"), fullAuto: false },
    });
    try {
      await instance.startupModelRefresh;
      const ids = instance.models.options.map((option) => option.id);
      expect(ids[0]).toBe("custom:Own-0");
      expect(ids).toContain("auto");
      expect(ids.length).toBeGreaterThan(2);
    } finally {
      await instance.dispose();
    }
  });

  const runDroidTurn = async (id: string, input: { model: string; variant?: string }) => {
    ensureDirs();
    chmodSync(FAKE_CLI, 0o755);
    const dump = join(scratch(`droid-${id}-`), "dump.json");
    process.env.FAKE_ACP_DUMP = dump;
    const instance = await DroidAgentDriver.create({
      instanceId: `droid-${id}`,
      displayName: undefined,
      environment: {},
      enabled: true,
      config: { cli: FAKE_CLI, fullAuto: false },
    });
    const recorder = recordEvents(instance.adapter);
    try {
      await instance.adapter.sendTurn({ threadId: `t-droid-${id}`, text: "go", ...input });
      const end = await recorder.until((event) => event.type === "turn.completed");
      return { end, events: recorder.events, calls: JSON.parse(readFileSync(`${dump}.config.json`, "utf8")) };
    } finally {
      recorder.stop();
      await instance.dispose();
    }
  };

  it("switches the model through its config option, then sends the picked effort as reasoning_effort", async () => {
    // The session starts on Tern Large, which has no "off"; Tern Small has it.
    process.env.FAKE_ACP_MODELS = "tern-large,tern-small";
    process.env.FAKE_ACP_VARIANTS = JSON.stringify({
      "tern-large": { id: "reasoning_effort", currentValue: "medium", options: [{ value: "low" }, { value: "medium" }] },
      "tern-small": { id: "reasoning_effort", currentValue: "high", options: [{ value: "off" }, { value: "high" }] },
    });
    const { end, calls } = await runDroidTurn("effort", { model: "tern-small", variant: "off" });
    expect(end).toMatchObject({ ok: true });
    expect(calls).toEqual([
      { method: "session/set_mode", params: { sessionId: "fake-acp-session", modeId: "normal" } },
      { method: "session/set_config_option", params: { sessionId: "fake-acp-session", configId: "model", value: "tern-small" } },
      { method: "session/set_config_option", params: { sessionId: "fake-acp-session", configId: "reasoning_effort", value: "off" } },
    ]);
  });

  it("switches models without an effort through the config option the session offers", async () => {
    process.env.FAKE_ACP_MODELS = "tern-large,tern-small";
    const { end, calls } = await runDroidTurn("no-effort", { model: "tern-small" });
    expect(end).toMatchObject({ ok: true });
    expect(calls).toContainEqual({
      method: "session/set_config_option",
      params: { sessionId: "fake-acp-session", configId: "model", value: "tern-small" },
    });
  });

  it("runs a picked model on a CLI that only offers session/set_model", async () => {
    process.env.FAKE_ACP_SESSION_MODELS = "tern-large|Tern Large,tern-small|Tern Small";
    const { end, calls } = await runDroidTurn("legacy", { model: "tern-small" });
    expect(end).toMatchObject({ ok: true });
    expect(calls).toContainEqual({ method: "session/set_model", params: { sessionId: "fake-acp-session", modelId: "tern-small" } });
  });

  it("runs a picked model on a CLI that lists no models at all", async () => {
    const { end, calls } = await runDroidTurn("bare", { model: "tern-small" });
    expect(end).toMatchObject({ ok: true });
    expect(calls).toContainEqual({ method: "session/set_model", params: { sessionId: "fake-acp-session", modelId: "tern-small" } });
  });
});

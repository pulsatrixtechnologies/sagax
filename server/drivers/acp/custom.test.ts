// Contract tests for the bring-your-own ACP driver. The scripted fake ACP
// CLI stands in for "any agent that speaks ACP over stdio" — exactly the
// promise the driver makes to users.
import { chmodSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ensureDirs } from "../../config.ts";
import type { ProviderInstance } from "../../contracts.ts";
import { recordEvents, type EventRecorder } from "../../testing/events.ts";
import { CustomAcpDriver } from "./custom.ts";
import { removeTempDir } from "../../testing/cleanup.ts";

const FAKE_CLI = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "testing", "fake-acp-cli.ts");

describe("CustomAcpDriver config", () => {
  it("teaches instead of ENOENT when the command is missing or blank", async () => {
    expect(() => CustomAcpDriver.decodeConfig({})).toThrow(/Set CLI|config\.json/);
    expect(() => CustomAcpDriver.decodeConfig({ cli: "   " })).toThrow(/<your-agent> acp/);
    // registry uses defaultConfig() verbatim when the entry has no config —
    // create() must reject with the same teaching message, never spawn ""
    await expect(
      CustomAcpDriver.create({
        instanceId: "custom-blank",
        displayName: undefined,
        environment: {},
        enabled: true,
        config: CustomAcpDriver.defaultConfig(),
      }),
    ).rejects.toThrow(/<your-agent> acp/);
  });

  it("keeps a real command verbatim, wrapper strings included", () => {
    expect(CustomAcpDriver.decodeConfig({ cli: "fx acp", fullAuto: true })).toMatchObject({
      cli: "fx acp",
      fullAuto: true,
    });
  });

  it("keeps a model list and thinking levels so each bot can choose them", async () => {
    const decoded = CustomAcpDriver.decodeConfig({
      cli: "fx acp",
      models: [{ id: "fast", label: "Fast" }, { id: " " }, { id: "deep" }],
      effortLevels: ["low", "high", "nope"],
    });
    expect(decoded.models).toEqual({
      default: "fast",
      options: [{ id: "fast", label: "Fast", custom: true }, { id: "deep", label: "deep", custom: true }],
    });
    expect(decoded.effortLevels).toEqual(["low", "high"]);
    const instance = await CustomAcpDriver.create({
      instanceId: "custom-levels",
      displayName: "Custom",
      environment: {},
      enabled: true,
      config: decoded,
    });
    expect(instance.models.options.map((model) => model.id)).toEqual(["fast", "deep"]);
    expect(instance.adapter.capabilities.effortLevels).toEqual(["low", "high"]);
    await instance.dispose();
  });

  it("advertises the custom rail, multi-instance, and the passthrough model", () => {
    expect(CustomAcpDriver.metadata).toMatchObject({
      access: "custom",
      supportsMultipleInstances: true,
    });
    expect(CustomAcpDriver.models).toEqual({
      default: "agent-default",
      options: [{ id: "agent-default", label: "Agent default", custom: true }],
    });
    // no install descriptor: there is nothing generic to install
    expect(CustomAcpDriver.install).toBeUndefined();
  });
});

describe("CustomAcpDriver turns (fake CLI)", () => {
  let instance: ProviderInstance;
  let recorder: EventRecorder;
  let scratch: string;

  const create = async (environment: Record<string, string> = {}) => {
    instance = await CustomAcpDriver.create({
      instanceId: "custom-test",
      displayName: "Custom Test",
      environment,
      enabled: true,
      config: { cli: FAKE_CLI, fullAuto: false },
    });
    recorder = recordEvents(instance.adapter);
  };

  beforeEach(() => {
    ensureDirs();
    chmodSync(FAKE_CLI, 0o755);
    scratch = mkdtempSync(join(tmpdir(), "omb-custom-acp-test-"));
  });

  afterEach(async () => {
    delete process.env.FAKE_ACP_MODE;
    delete process.env.FAKE_ACP_DUMP;
    delete process.env.FAKE_ACP_LAUNCH_COUNT_FILE;
    delete process.env.XAI_API_KEY;
    recorder?.stop();
    await instance?.dispose();
    await removeTempDir(scratch);
  });

  it("replaces the session when the agents server's token changes between turns", async () => {
    const launches = join(scratch, "launches.txt");
    const dump = join(scratch, "launch.json");
    process.env.FAKE_ACP_LAUNCH_COUNT_FILE = launches;
    process.env.FAKE_ACP_DUMP = dump;
    await create();
    const turn = (text: string, token: string) => ({
      threadId: "custom-agents", text, model: "agent-default",
      integrations: { agents: { command: "node", args: ["agents-proxy"], env: { SAGAX_TOKEN: token } } },
    });
    const mounted = () => (JSON.parse(readFileSync(`${dump}.mcp.json`, "utf8")) as Array<{ name: string; env: Array<{ name: string; value: string }> }>)
      .find((server) => server.name === "agents");
    const first = await instance.adapter.sendTurn(turn("hello", "generation-1-token"));
    await recorder.until((event) => event.type === "turn.completed" && event.turnId === first.turnId);
    expect(mounted()?.env).toContainEqual({ name: "SAGAX_TOKEN", value: "generation-1-token" });
    const before = Number(readFileSync(launches, "utf8"));
    const same = await instance.adapter.sendTurn(turn("same configuration", "generation-1-token"));
    await recorder.until((event) => event.type === "turn.completed" && event.turnId === same.turnId);
    expect(Number(readFileSync(launches, "utf8"))).toBe(before);
    const second = await instance.adapter.sendTurn(turn("follow up", "generation-2-token"));
    await recorder.until((event) => event.type === "turn.completed" && event.turnId === second.turnId);
    // The pooled session would carry the old token: the process restarts and the new one mounts.
    expect(Number(readFileSync(launches, "utf8"))).toBe(before + 1);
    expect(mounted()?.env).toContainEqual({ name: "SAGAX_TOKEN", value: "generation-2-token" });
  });

  it("runs a full turn through an arbitrary ACP CLI with canonical events", async () => {
    await create();
    const { turnId } = await instance.adapter.sendTurn({ threadId: "t-custom", text: "hi" });
    await recorder.until((e) => e.type === "turn.completed");

    const types = recorder.events.map((e) => e.type);
    expect(types).toEqual([
      "turn.started",
      "session.started",
      "content.delta",
      "item.completed", // assistant text
      "item.started", // tool tc-1
      "item.completed", // tool tc-1 done
      "thread.token-usage.updated",
      "turn.completed",
    ]);
    expect(recorder.events.every((e) => e.turnId === turnId && e.provider === "customAcp")).toBe(true);
    const text = recorder.events.find((e) => e.type === "item.completed" && (e as { itemType?: string }).itemType === "assistant_text")!;
    expect((text as { text?: string }).text).toBe("hello from fake acp");
    expect(recorder.events.at(-1)).toMatchObject({ type: "turn.completed", ok: true });
  });

  it("passes instance env to the child but strips foreign provider keys", async () => {
    process.env.XAI_API_KEY = "xai-should-not-leak";
    const dump = join(scratch, "dump.json");
    process.env.FAKE_ACP_DUMP = dump;
    await create({ MY_AGENT_TOKEN: "tok-123" });
    await instance.adapter.sendTurn({ threadId: "t-custom-env", text: "hi" });
    await recorder.until((e) => e.type === "turn.completed");

    const seen = JSON.parse(readFileSync(dump, "utf8")) as { env: Record<string, string | undefined> };
    expect(seen.env.MY_AGENT_TOKEN).toBe("tok-123");
    // deny-by-default credential hygiene: a custom CLI never inherits
    // another provider's billing key
    expect(seen.env.XAI_API_KEY).toBeUndefined();
  });

  it("reports available with a working CLI and no sign-in requirement", async () => {
    await create();
    const snapshot = await instance.snapshot();
    expect(snapshot).toMatchObject({ state: "available" });
  });
});

it("keeps the probe separate from the ACP command", () => {
  expect(CustomAcpDriver.decodeConfig({ cli: "iris acp", versionCommand: "iris info" })).toMatchObject({ cli: "iris acp", versionCommand: "iris info" });
  for (const versionCommand of [" ", null, 3]) expect(() => CustomAcpDriver.decodeConfig({ cli: "iris", versionCommand })).toThrow(/versionCommand/);
});

it("runs the complete version command without starting the agent", async () => {
  const instance = await CustomAcpDriver.create({
    instanceId: "iris", displayName: "Iris", enabled: true, environment: {},
    config: CustomAcpDriver.decodeConfig({ cli: "iris-uninstalled acp", versionCommand: "node -v" }),
  });
  try { expect(await instance.snapshot()).toMatchObject({ state: "available", version: process.version }); }
  finally { await instance.dispose(); }
});

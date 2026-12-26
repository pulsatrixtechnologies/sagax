// Memory upkeep's one-shot text call on the ACP engines (generateMemoryText,
// ./background-text.ts), against the fake ACP CLI: a fresh tool-free session
// on the engine's own CLI, refusing any tool or permission, and the usage
// it reports. Main had no such call, so these engines never learned.
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ensureDirs } from "../../config.ts";
import type { ProviderDriver, ProviderInstance, TextGenerationUsage } from "../../contracts.ts";
import { removeTempDir } from "../../testing/cleanup.ts";
import * as procs from "../../procs.ts";
import { classifyRoutineFailure } from "../../routines/routine-recovery.ts";
import { OUT_OF_CREDITS } from "../../../shared/engine-limit-words.ts";
import { createAcpDriver, type AcpConfig, type AcpSupport } from "./core.ts";
import { CursorAgentDriver } from "./cursor.ts";
import { GeminiAgentDriver } from "./gemini.ts";
import { GrokAgentDriver } from "./grok.ts";
import { QwenAgentDriver } from "./qwen.ts";

const FAKE_CLI = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "testing", "fake-acp-cli.ts");
const ENV_KEYS = ["FAKE_ACP_MODE", "FAKE_ACP_DUMP", "FAKE_ACP_DUMP_PROMPT", "FAKE_ACP_TEXT_REPLY", "FAKE_ACP_TEXT_USAGE", "FAKE_ACP_LAUNCH_COUNT_FILE"];

describe("ACP memory one-shot (generateMemoryText)", () => {
  let instance: ProviderInstance | undefined;
  let scratch: string;

  const create = async (driver: ProviderDriver<AcpConfig>) => {
    instance = await driver.create({ instanceId: "acp-memory-test", displayName: "ACP memory", environment: {}, enabled: true, config: { cli: FAKE_CLI, fullAuto: true } });
    return instance;
  };

  beforeEach(() => {
    ensureDirs();
    chmodSync(FAKE_CLI, 0o755);
    scratch = mkdtempSync(join(tmpdir(), "omb-acp-memory-test-"));
  });

  afterEach(async () => {
    for (const key of ENV_KEYS) delete process.env[key];
    await instance?.dispose();
    instance = undefined;
    await removeTempDir(scratch);
  });

  it.each([
    ["grok cli", GrokAgentDriver],
    ["gemini", GeminiAgentDriver],
    ["cursor", CursorAgentDriver],
    ["qwen", QwenAgentDriver],
  ])("answers with the engine's own text on %s, in a fresh session with no MCP servers", async (_name, driver) => {
    process.env.FAKE_ACP_TEXT_REPLY = '[{"text":"The person likes jazz","kind":"preference"}]';
    process.env.FAKE_ACP_DUMP = join(scratch, "dump.json");
    const engine = await create(driver);
    expect(engine.generateText).toBeUndefined();
    const usage: TextGenerationUsage[] = [];
    const answer = await engine.generateMemoryText!("You are the CAPTURE step", { onUsage: (row) => usage.push(row) });
    expect(answer).toBe('[{"text":"The person likes jazz","kind":"preference"}]');
    const session = JSON.parse(readFileSync(`${process.env.FAKE_ACP_DUMP}.session.json`, "utf8"));
    expect(session.mcpServers).toEqual([]);
    // an empty folder of its own, removed afterwards
    expect(session.cwd).toMatch(/omb-acp-memory-/);
    expect(existsSync(session.cwd)).toBe(false);
    expect(usage).toEqual([expect.objectContaining({ input: 12, output: 4 })]);
  });

  it.each([
    ["beside the input", { inputTokens: 10, outputTokens: 10, cachedReadTokens: 90, totalTokens: 110 }, { input: 100, output: 10, cachedInput: 90 }],
    ["beside the input", { inputTokens: 5030, outputTokens: 3, cachedReadTokens: 152960, totalTokens: 157993 }, { input: 157990, output: 3, cachedInput: 152960 }],
    ["inside the input", { inputTokens: 1000, outputTokens: 10, cachedReadTokens: 800, totalTokens: 1010 }, { input: 1000, output: 10, cachedInput: 800 }],
    ["not at all", { inputTokens: 900, outputTokens: 20, totalTokens: 920 }, { input: 900, output: 20 }],
    ["with overflowing cache reads", { inputTokens: 1e308, outputTokens: 10, cachedReadTokens: 1e308 }, { input: 1e308, output: 10 }],
    ["with no input count", { outputTokens: 20, cachedReadTokens: 800 }, { output: 20 }],
  ])("books cache reads the agent reports %s", async (_name, reported, booked) => {
    process.env.FAKE_ACP_TEXT_REPLY = "[]";
    process.env.FAKE_ACP_TEXT_USAGE = JSON.stringify(reported);
    const usage: TextGenerationUsage[] = [];
    await (await create(GeminiAgentDriver)).generateMemoryText!("prompt", { onUsage: (row) => usage.push(row) });
    expect(usage).toEqual([{ model: usage[0]?.model, ...booked }]);
  });

  it("runs in the interactive mode even on an instance set to full auto", async () => {
    process.env.FAKE_ACP_TEXT_REPLY = "[]";
    process.env.FAKE_ACP_DUMP = join(scratch, "dump.json");
    await (await create(GrokAgentDriver)).generateMemoryText!("prompt");
    const { argv } = JSON.parse(readFileSync(process.env.FAKE_ACP_DUMP, "utf8"));
    expect(argv.slice(0, 2)).toEqual(["--permission-mode", "default"]);
  });

  it("does not inflate FAKE_ACP_LAUNCH_COUNT_FILE (#1970)", async () => {
    process.env.FAKE_ACP_TEXT_REPLY = "[]";
    const countFile = join(scratch, "launches.txt");
    writeFileSync(countFile, "0");
    process.env.FAKE_ACP_LAUNCH_COUNT_FILE = countFile;
    process.env.FAKE_ACP_DUMP = join(scratch, "dump.json");
    await (await create(GrokAgentDriver)).generateMemoryText!("prompt");
    expect(Number(readFileSync(countFile, "utf8").trim())).toBe(0);
    // Still a real one-shot process: dump was written, marked as background.
    const dump = JSON.parse(readFileSync(process.env.FAKE_ACP_DUMP, "utf8"));
    expect(dump.env.SAGAX_ACP_BACKGROUND_TEXT).toBe("1");
  });

  it("leaves a chat session's tool and prompt dumps alone (#4063)", async () => {
    // Memory upkeep runs on the chat's own CLI after the chat goes quiet. Its
    // tool-free session must not replace what the chat turn was handed, or a
    // test reading the turn's mounts sees an empty list (#4063).
    process.env.FAKE_ACP_TEXT_REPLY = "[]";
    process.env.FAKE_ACP_DUMP = join(scratch, "dump.json");
    process.env.FAKE_ACP_DUMP_PROMPT = "1";
    const mounts = JSON.stringify([{ name: "agents", command: "node", args: [], env: [] }]);
    const prompt = JSON.stringify([{ type: "text", text: "the chat turn" }]);
    writeFileSync(`${process.env.FAKE_ACP_DUMP}.mcp.json`, mounts);
    writeFileSync(`${process.env.FAKE_ACP_DUMP}.prompt.json`, prompt);
    await (await create(GrokAgentDriver)).generateMemoryText!("prompt");
    expect(JSON.parse(readFileSync(`${process.env.FAKE_ACP_DUMP}.session.json`, "utf8")).mcpServers).toEqual([]);
    expect(readFileSync(`${process.env.FAKE_ACP_DUMP}.mcp.json`, "utf8")).toBe(mounts);
    expect(readFileSync(`${process.env.FAKE_ACP_DUMP}.prompt.json`, "utf8")).toBe(prompt);
  });

  it("fails closed when the agent reaches for a tool", async () => {
    const engine = await create(GrokAgentDriver);
    // the default fake turn streams text and then a tool call
    await expect(engine.generateMemoryText!("prompt")).rejects.toThrow(/tried to use a tool/);
  });

  it("refuses a permission request instead of answering it", async () => {
    process.env.FAKE_ACP_MODE = "permission";
    const engine = await create(GrokAgentDriver);
    await expect(engine.generateMemoryText!("prompt")).rejects.toThrow(/may not use|tried to use a tool/);
  });

  it("keeps the provider's words of a JSON-RPC internal error, so the cause reads as used-up credit", async () => {
    // Production 0.8.132 to 0.8.134: "Grok background Internal error" at
    // every start, xAI's own reason dropped from error.data.
    process.env.FAKE_ACP_MODE = "prompt-payment-required";
    const engine = await create(GrokAgentDriver);
    const error = await engine.generateMemoryText!("prompt").then(() => null, (failure: Error) => failure);
    expect(error?.message).toMatch(/^Grok background Internal error: API error \(status 402 Payment Required\): Grok Build usage balance exhausted \(session\/prompt\)$/);
    expect(OUT_OF_CREDITS.test(error?.message ?? "")).toBe(true);
    expect(classifyRoutineFailure(error?.message ?? "")).toEqual({ kind: "owner", cause: "credits" });
    expect((error as Error & { data?: { http_status?: number } }).data?.http_status).toBe(402);
  });

  it("stops on abort", async () => {
    process.env.FAKE_ACP_MODE = "hang";
    const engine = await create(GrokAgentDriver);
    const controller = new AbortController();
    const pending = engine.generateMemoryText!("prompt", { signal: controller.signal });
    setTimeout(() => controller.abort(), 200);
    await expect(pending).rejects.toThrow(/aborted/);
  });

  it.each([false, true])("waits for process shutdown before removing its folder (tool refusal: %s)", async (refused) => {
    if (!refused) process.env.FAKE_ACP_TEXT_REPLY = "[]";
    const engine = await create(GrokAgentDriver);
    const kill = procs.killCliTree;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const stop = vi.spyOn(procs, "killCliTree").mockImplementation(async (child, timeout) => {
      await gate;
      return kill(child, timeout);
    });
    let settled = false;
    const pending = engine.generateMemoryText!("prompt").then(
      (text) => { settled = true; return text; },
      (error: Error) => { settled = true; return error; },
    );
    try {
      await expect.poll(() => stop.mock.calls.length).toBe(1);
      expect(settled).toBe(false);
    } finally {
      release();
      await pending;
      await Promise.all(stop.mock.calls.map(([child]) => kill(child)));
      stop.mockRestore();
    }
    const outcome = await pending;
    if (refused) expect(outcome).toEqual(expect.objectContaining({ message: expect.stringMatching(/tried to use a tool/) }));
    else expect(outcome).toBe("[]");
  });

  it("is absent on an engine that opts out", async () => {
    const support: AcpSupport = {
      driverKind: "opt-out-test", displayName: "Opt out", models: { default: "m", options: [{ id: "m", label: "m" }] },
      defaultCli: FAKE_CLI, nativeSource: "opt-out-test.acp", loginNote: "sign in", spawnArgs: () => [],
      pickAuthMethod: () => null, authFailure: "continue", isAuthenticated: () => true, backgroundText: false,
    };
    const opted = await create(createAcpDriver(support));
    expect(opted.generateMemoryText).toBeUndefined();
    expect(opted.reviewPermission).toBeUndefined();
  });

  it("reviews a permission on the same tool-free session and refuses a tool (lot A1b)", async () => {
    process.env.FAKE_ACP_TEXT_REPLY = '{"decision":"none"}';
    process.env.FAKE_ACP_DUMP = join(scratch, "dump.json");
    const engine = await create(GrokAgentDriver);
    expect(engine.generateText).toBeUndefined();
    await expect(engine.reviewPermission!("judge this card")).resolves.toBe('{"decision":"none"}');
    const session = JSON.parse(readFileSync(`${process.env.FAKE_ACP_DUMP}.session.json`, "utf8"));
    expect(session.mcpServers).toEqual([]);
    expect(session.cwd).toMatch(/omb-acp-review-/);
    delete process.env.FAKE_ACP_TEXT_REPLY;
    await expect(engine.reviewPermission!("judge this card")).rejects.toThrow(/tried to use a tool/);
  });
});

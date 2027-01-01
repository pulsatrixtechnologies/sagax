// Every engine the server registers must have a capability row, and the
// row must say what the driver really does: the level rule and the
// continuation rule read these flags, never driver names. The expected
// table is written out in full so a change in shared/approval-mode.ts or
// in a driver's resume path is a visible diff here, not a silent shift.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { BUILT_IN_DRIVERS } from "../drivers/builtIn.ts";
import { MAX_CHAT_ROUNDS } from "../drivers/openai-chat-shared.ts";
import { ENGINE_KINDS, engineCapabilities, engineOperationsShown, replaysTranscriptNatively, type EngineCapabilities } from "./capabilities.ts";

const chat: EngineCapabilities = { resume: false, nativeReviewer: false, full: true, edits: false, stepCap: 64, subagents: false };
// No permissive mode of its own: Full is the harness answering what it leaves.
const bare: EngineCapabilities = { resume: true, nativeReviewer: false, full: true, edits: false, subagents: false };

const EXPECTED: Record<string, EngineCapabilities> = {
  claudeAgent: { resume: true, nativeReviewer: true, full: true, edits: true, subagents: false },
  codex: { resume: true, nativeReviewer: true, full: true, edits: false, subagents: false },
  piAgent: bare,
  antigravityAgent: { resume: true, nativeReviewer: false, full: true, edits: true, subagents: false },
  grokAgent: { resume: true, nativeReviewer: true, full: true, edits: true, subagents: false },
  geminiAgent: { resume: true, nativeReviewer: false, full: true, edits: true, subagents: false },
  kimiAgent: bare,
  droidAgent: bare,
  cursorAgent: { resume: true, nativeReviewer: true, full: true, edits: false, subagents: false },
  museCode: { resume: true, nativeReviewer: false, full: true, edits: false, subagents: false },
  opencodeGo: { resume: true, nativeReviewer: false, full: true, edits: false, subagents: false },
  qwenAgent: { resume: true, nativeReviewer: true, full: true, edits: true, subagents: false },
  hermesAgent: bare,
  deepseekAgent: bare,
  clineAgent: { resume: true, nativeReviewer: false, full: true, edits: false, subagents: false },
  copilotAgent: bare,
  customAcp: bare,
  vibeAgent: bare,
  kiroAgent: bare,
  minimaxCodeAgent: bare,
  qoderAgent: bare,
  commandCodeAgent: bare,
  devinAgent: bare,
  "openai-compat": chat,
  grok: chat,
  minimax: chat,
  mistral: chat,
  cerebras: chat,
  groq: chat,
  meta: chat,
};

describe("engineCapabilities", () => {
  it("has a row for every registered driver, and no row without a driver", () => {
    const registered = BUILT_IN_DRIVERS.map((driver) => driver.driverKind);
    expect(registered.length).toBeGreaterThan(0);
    for (const kind of registered) {
      expect(ENGINE_KINDS, `${kind} is registered in server/drivers/builtIn.ts but has no row in server/runtime/capabilities.ts`).toContain(kind);
      expect(Object.hasOwn(EXPECTED, kind), `${kind} is registered but this test has no expected row for it`).toBe(true);
    }
    for (const kind of ENGINE_KINDS) expect(registered, `${kind} has a capability row but no registered driver`).toContain(kind);
  });

  it.each(Object.entries(EXPECTED))("%s", (kind, expected) => {
    expect(engineCapabilities(kind)).toEqual(expected);
  });

  it("answers conservatively for an unknown or absent engine, Full aside: every engine runs it", () => {
    const none: EngineCapabilities = { resume: false, nativeReviewer: false, full: true, edits: false, subagents: false };
    expect(engineCapabilities(undefined)).toEqual(none);
    expect(engineCapabilities("someFutureEngine")).toEqual(none);
    // a prototype name is not an engine
    expect(engineCapabilities("constructor")).toEqual(none);
    expect(engineCapabilities("__proto__")).toEqual(none);
  });

  it("says how an engine shows this server each operation before it runs only for the engines checked for it", () => {
    // every engine whose tools this server runs itself (the chat family, which it replays the transcript to) shows them all
    for (const kind of ENGINE_KINDS) if (replaysTranscriptNatively(kind)) expect(engineOperationsShown(kind), kind).toBe("server");
    // an engine that runs its own tools is shown only where it asks first; one never checked for it is not
    const own = ENGINE_KINDS.filter((kind) => !replaysTranscriptNatively(kind));
    expect(own.every((kind) => engineOperationsShown(kind) !== "server")).toBe(true);
    expect(own.filter((kind) => engineOperationsShown(kind) === "asked")).toHaveLength(1);
    expect(own.filter((kind) => engineOperationsShown(kind) === undefined).length).toBeGreaterThan(0);
    for (const unknown of [undefined, "no-such-engine", "constructor"]) expect(engineOperationsShown(unknown)).toBeUndefined();
  });

  it("gives no engine subagents today", () => {
    for (const kind of ENGINE_KINDS) expect(engineCapabilities(kind).subagents).toBe(false);
  });

  it("leaves stepCap off engines that bound their own turns", () => {
    for (const kind of ENGINE_KINDS) {
      const caps = engineCapabilities(kind);
      if (caps.resume) expect("stepCap" in caps, `${kind} keeps a native session and needs no step cap`).toBe(false);
      else expect(caps.stepCap, `${kind} replays the transcript and needs the chat family's cap`).toBe(64);
    }
  });

  it("keeps the chat family's step cap equal to the chat runtime's MAX_CHAT_ROUNDS", () => {
    expect(engineCapabilities("openai-compat").stepCap).toBe(MAX_CHAT_ROUNDS);
  });
});

describe("replaysTranscriptNatively", () => {
  const root = fileURLToPath(new URL("../drivers/", import.meta.url));
  const sources = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? sources(join(dir, entry.name))
      : entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts") ? [join(dir, entry.name)] : []);
  const chatKinds = sources(root).flatMap((file) => {
    const text = readFileSync(file, "utf8");
    if (!text.includes("createOpenAIChatRuntime(")) return [];
    const kind = /driverKind: "([^"]+)"/.exec(text)?.[1] ?? /DRIVER_KIND = "([^"]+)"/.exec(text)?.[1];
    expect(kind, `${file} calls createOpenAIChatRuntime but declares no readable driverKind`).toBeDefined();
    return [kind!];
  });

  it("finds the chat-completions family", () => {
    expect(chatKinds.length).toBeGreaterThanOrEqual(6);
  });

  it("is true for every driver built on createOpenAIChatRuntime, and for no other", () => {
    for (const kind of BUILT_IN_DRIVERS.map((driver) => driver.driverKind)) {
      expect(replaysTranscriptNatively(kind), kind).toBe(chatKinds.includes(kind));
    }
    expect(replaysTranscriptNatively("someFutureEngine")).toBe(false);
    expect(replaysTranscriptNatively(undefined)).toBe(false);
  });
});

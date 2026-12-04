import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ensureDirs } from "../../config.ts";
import { recordEvents } from "../../testing/events.ts";
import { removeTempDir } from "../../testing/cleanup.ts";
import { QUESTION_UNANSWERED_NOTE } from "../../../shared/ask-question.ts";
import {
  classifyCursorError,
  createCursorAgentDriver,
  CursorAgentDriver,
  decodeCursorAuthStatus,
  decodeCursorAuthText,
  decodeCursorModelCatalog,
  decodeCursorModelText,
  matchCursorAcpModel,
  STATIC_CURSOR_MODELS,
  resolveCursorAcpModelId,
} from "./cursor.ts";

const FAKE_CLI = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "testing", "fake-acp-cli.ts");

describe("decodeCursorAuthStatus", () => {
  it("reads isAuthenticated from live CLI JSON", () => {
    expect(decodeCursorAuthStatus({ isAuthenticated: true })).toBe(true);
    expect(decodeCursorAuthStatus({ isAuthenticated: false })).toBe(false);
  });

  it("accepts sibling field names without inventing a yes from a missing flag", () => {
    expect(decodeCursorAuthStatus({ authenticated: true })).toBe(true);
    expect(decodeCursorAuthStatus({ loggedIn: false })).toBe(false);
    expect(decodeCursorAuthStatus({ auth: { isAuthenticated: true } })).toBe(true);
    expect(decodeCursorAuthStatus({ email: "user@example.com" })).toBeNull();
    expect(decodeCursorAuthStatus("logged in")).toBeNull();
  });
});

describe("decodeCursorAuthText", () => {
  it("recognizes the documented status output without confusing logged-out text", () => {
    expect(decodeCursorAuthText("✓ Login successful! Logged in")).toBe(true);
    expect(decodeCursorAuthText("Not logged in")).toBe(false);
    expect(decodeCursorAuthText("Cursor Agent CLI")).toBeNull();
  });
});

describe("decodeCursorModelCatalog", () => {
  it("merges live ids onto the static cloud set", () => {
    const catalog = decodeCursorModelCatalog({
      default: "composer-2.5",
      models: [
        { id: "composer-2.5", name: "Composer 2.5" },
        { id: "cursor-live", displayName: "Cursor Live" },
        { id: "bad id" },
        "gpt-5.3-codex",
      ],
    });
    expect(catalog?.default).toBe("composer-2.5");
    expect(catalog?.options.slice(0, STATIC_CURSOR_MODELS.options.length)).toEqual(STATIC_CURSOR_MODELS.options);
    expect(catalog?.options).toContainEqual({ id: "cursor-live", label: "Cursor Live" });
    expect(catalog?.options.some((option) => option.id === "bad id")).toBe(false);
  });

  it("reads { data: [...] } and a bare array", () => {
    expect(decodeCursorModelCatalog({ data: [{ id: "extra-one", label: "Extra One" }] })?.options).toContainEqual({
      id: "extra-one",
      label: "Extra One",
    });
    expect(decodeCursorModelCatalog(["composer-2.5", "brand-new"])?.options).toContainEqual({
      id: "brand-new",
      label: "Brand New",
    });
  });

  it("returns null for an unusable payload so the static fallback can win", () => {
    expect(decodeCursorModelCatalog(null)).toBeNull();
    expect(decodeCursorModelCatalog({ models: [] })).toBeNull();
    expect(decodeCursorModelCatalog({ hello: "world" })).toBeNull();
  });
});

describe("decodeCursorModelText", () => {
  it("parses slug-label lines and (default)/(current) markers", () => {
    const catalog = decodeCursorModelText(`
Available models

auto - Auto (default)
composer-2.5 - Composer 2.5 (current)
cursor-text - Cursor Text
`);
    expect(catalog?.default).toBe("auto");
    expect(catalog?.options).toContainEqual({ id: "cursor-text", label: "Cursor Text" });
    expect(catalog?.options).toContainEqual({ id: "composer-2.5", label: "Composer 2.5" });
  });

  it("falls back to the first parsed id when static default is absent", () => {
    const catalog = decodeCursorModelText("cursor-only - Cursor Only");
    expect(catalog?.default).toBe("cursor-only");
  });
});

describe("classifyCursorError", () => {
  it("maps auth and subscription failures onto provider codes", () => {
    expect(classifyCursorError({ code: -32000, message: "Authentication required" })).toBe("invalid_credentials");
    expect(classifyCursorError(new Error("not logged in"))).toBe("invalid_credentials");
    expect(classifyCursorError(new Error("upgrade your subscription"))).toBe("inactive_subscription");
    expect(classifyCursorError(new Error("model not found"))).toBeUndefined();
  });
});

describe("CursorAgentDriver", () => {
  const scratchDirs: string[] = [];

  afterEach(async () => {
    delete process.env.FAKE_ACP_DUMP;
    delete process.env.FAKE_ACP_AUTH;
    delete process.env.FAKE_ACP_AUTH_METHOD;
    delete process.env.FAKE_ACP_RPC_APPEND_FILE;
    delete process.env.CURSOR_API_KEY;
    delete process.env.CURSOR_AUTH_TOKEN;
    delete process.env.XAI_API_KEY;
    for (const dir of scratchDirs.splice(0)) await removeTempDir(dir);
  });

  it("defaults to the unambiguous cursor-agent binary and declares cross-platform setup", () => {
    expect(CursorAgentDriver.decodeConfig(undefined)).toEqual({
      cli: "cursor-agent",
      fullAuto: false,
      workspace: undefined,
    });
    expect(CursorAgentDriver.driverKind).toBe("cursorAgent");
    expect(CursorAgentDriver.install?.command).toMatchObject({
      darwin: expect.stringContaining("cursor.com/install"),
      linux: expect.stringContaining("cursor.com/install"),
      win32: expect.stringContaining("cursor.com/install"),
    });
    expect(CursorAgentDriver.install?.signInCommand).toBe("cursor-agent login");
  });

  it("refreshes the catalog from `cursor-agent models` on the instance CLI", async () => {
    chmodSync(FAKE_CLI, 0o755);
    const driver = createCursorAgentDriver();
    const instance = await driver.create({
      instanceId: "cursor-catalog",
      displayName: "Cursor",
      environment: {},
      enabled: true,
      config: { cli: FAKE_CLI, fullAuto: false },
    });
    try {
      expect(instance.models.options.some((option) => option.id === "cursor-live")).toBe(true);
      expect(instance.models.default).toBe("auto");
    } finally {
      await instance.dispose();
    }
  });

  it("treats CURSOR_API_KEY as signed in without asking the CLI", async () => {
    chmodSync(FAKE_CLI, 0o755);
    const instance = await CursorAgentDriver.create({
      instanceId: "cursor-key",
      displayName: "Cursor",
      environment: { CURSOR_API_KEY: "key-from-env" },
      enabled: true,
      config: { cli: FAKE_CLI, fullAuto: false },
    });
    try {
      expect((await instance.snapshot()).authenticated).toBe(true);
    } finally {
      await instance.dispose();
    }
  });

  it("reads isAuthenticated from `cursor-agent status --format json`", async () => {
    chmodSync(FAKE_CLI, 0o755);
    process.env.FAKE_ACP_AUTH = "0";
    const loggedOut = await CursorAgentDriver.create({
      instanceId: "cursor-status-out",
      displayName: "Cursor",
      environment: {},
      enabled: true,
      config: { cli: FAKE_CLI, fullAuto: false },
    });
    try {
      expect((await loggedOut.snapshot()).authenticated).toBe(false);
    } finally {
      await loggedOut.dispose();
    }

    delete process.env.FAKE_ACP_AUTH;
    const loggedIn = await CursorAgentDriver.create({
      instanceId: "cursor-status-in",
      displayName: "Cursor",
      environment: {},
      enabled: true,
      config: { cli: FAKE_CLI, fullAuto: false },
    });
    try {
      expect((await loggedIn.snapshot()).authenticated).toBe(true);
    } finally {
      await loggedIn.dispose();
    }
  });

  it("spawns `agent [--force] [--model …] acp` and keeps Cursor credentials", async () => {
    ensureDirs();
    chmodSync(FAKE_CLI, 0o755);
    const scratch = mkdtempSync(join(tmpdir(), "omb-cursor-"));
    scratchDirs.push(scratch);
    const dump = join(scratch, "dump.json");
    process.env.FAKE_ACP_DUMP = dump;
    process.env.CURSOR_API_KEY = "cursor-should-keep";
    process.env.XAI_API_KEY = "xai-should-not-leak";

    const instance = await CursorAgentDriver.create({
      instanceId: "cursor-argv",
      displayName: "Cursor",
      environment: { CURSOR_API_KEY: "cursor-should-keep" },
      enabled: true,
      config: { cli: FAKE_CLI, fullAuto: true },
    });
    const recorder = recordEvents(instance.adapter);
    try {
      await instance.adapter.sendTurn({ threadId: "t-cursor", text: "hi", model: "gpt-5.3-codex", approvalMode: "full" });
      await recorder.until((e) => e.type === "turn.completed");

      const seen = JSON.parse(readFileSync(dump, "utf8"));
      expect(seen.argv).toEqual(["--force", "--approve-mcps", "--model", "gpt-5.3-codex", "acp"]);
      expect(seen.env.CURSOR_API_KEY).toBe("cursor-should-keep");
      expect(seen.env.XAI_API_KEY).toBeUndefined();

      const applied = JSON.parse(readFileSync(`${dump}.config.json`, "utf8"));
      expect(applied).toEqual([
        { method: "session/set_model", params: { sessionId: "fake-acp-session", modelId: "gpt-5.3-codex" } },
      ]);
      for (const approvalMode of ["auto", "ask"] as const) {
        const { turnId } = await instance.adapter.sendTurn({ threadId: "t-cursor", text: "continue", approvalMode, resumeCursor: "fake-acp-session" });
        await recorder.until((e) => e.type === "turn.completed" && e.turnId === turnId);
        expect(JSON.parse(readFileSync(dump, "utf8")).argv).toEqual(approvalMode === "auto" ? ["--auto-review", "--approve-mcps", "acp"] : ["--approve-mcps", "acp"]);
      }
    } finally {
      recorder.stop();
      await instance.dispose();
    }
  });

  it("sends cursor_login only when no Cursor key is in the agent's env", async () => {
    ensureDirs();
    chmodSync(FAKE_CLI, 0o755);
    const scratch = mkdtempSync(join(tmpdir(), "omb-cursor-auth-"));
    scratchDirs.push(scratch);
    process.env.FAKE_ACP_AUTH_METHOD = "cursor_login";
    const authenticateCalls = async (environment: Record<string, string>) => {
      const rpcFile = join(scratch, `rpc-${Object.keys(environment).join("-") || "none"}.jsonl`);
      process.env.FAKE_ACP_RPC_APPEND_FILE = rpcFile;
      const instance = await CursorAgentDriver.create({
        instanceId: "cursor-auth",
        displayName: "Cursor",
        environment,
        enabled: true,
        config: { cli: FAKE_CLI, fullAuto: false },
      });
      const recorder = recordEvents(instance.adapter);
      try {
        await instance.adapter.sendTurn({ threadId: "t-cursor-auth", text: "hi" });
        expect(await recorder.until((e) => e.type === "turn.completed")).toMatchObject({ ok: true });
      } finally {
        recorder.stop();
        await instance.dispose();
      }
      return readFileSync(rpcFile, "utf8").trim().split("\n")
        .map((line) => JSON.parse(line) as { method: string })
        .filter((entry) => entry.method === "authenticate").length;
    };

    expect(await authenticateCalls({})).toBe(1);
    expect(await authenticateCalls({ CURSOR_API_KEY: "key-from-env" })).toBe(0);
    expect(await authenticateCalls({ CURSOR_AUTH_TOKEN: "token-from-env" })).toBe(0);
  });

  it("omits --force when fullAuto is off and still completes a turn", async () => {
    ensureDirs();
    chmodSync(FAKE_CLI, 0o755);
    const scratch = mkdtempSync(join(tmpdir(), "omb-cursor-safe-"));
    scratchDirs.push(scratch);
    const dump = join(scratch, "dump.json");
    process.env.FAKE_ACP_DUMP = dump;

    const instance = await CursorAgentDriver.create({
      instanceId: "cursor-safe",
      displayName: "Cursor",
      environment: {},
      enabled: true,
      config: { cli: FAKE_CLI, fullAuto: false },
    });
    const recorder = recordEvents(instance.adapter);
    try {
      const { turnId } = await instance.adapter.sendTurn({ threadId: "t-cursor-safe", text: "hi" });
      await recorder.until((e) => e.type === "turn.completed");
      expect(JSON.parse(readFileSync(dump, "utf8")).argv).toEqual(["--approve-mcps", "acp"]);
      expect(recorder.events.every((e) => e.turnId === turnId && e.provider === "cursorAgent")).toBe(true);
      expect(recorder.events.at(-1)).toMatchObject({ type: "turn.completed", ok: true });
    } finally {
      recorder.stop();
      await instance.dispose();
    }
  });

  describe("cursor/ask_question", () => {
    // The wire shape as cursor-agent 2026.10.01 sends it
    // (src/acp/interaction-handlers/ask-question-handler.ts): no sessionId,
    // a prompt per question, option ids, and allowMultiple.
    const TWO_QUESTIONS = {
      toolCallId: "ask-1",
      title: "Setup",
      questions: [
        { id: "color", prompt: "Which color?", options: [{ id: "blue-id", label: "Blue" }, { id: "green-id", label: "Green" }], allowMultiple: false },
        { id: "sizes", prompt: "Which sizes?", options: [{ id: "s-id", label: "Small" }, { id: "m-id", label: "Medium, roomy" }, { id: "l-id", label: "Large" }], allowMultiple: true },
      ],
    };
    let scratch: string;
    let instance: Awaited<ReturnType<typeof CursorAgentDriver.create>>;
    let recorder: ReturnType<typeof recordEvents>;

    const start = async (threadId: string, env: Record<string, string> = {}) => {
      ensureDirs();
      chmodSync(FAKE_CLI, 0o755);
      scratch = mkdtempSync(join(tmpdir(), "sagax-cursor-ask-"));
      Object.assign(process.env, { FAKE_ACP_MODE: "ask-question", FAKE_ACP_ASK_ANSWER: join(scratch, "answer.json"), ...env });
      instance = await CursorAgentDriver.create({
        instanceId: "cursor-ask",
        displayName: "Cursor",
        environment: {},
        enabled: true,
        config: { cli: FAKE_CLI, fullAuto: false },
      });
      recorder = recordEvents(instance.adapter);
      const { turnId } = await instance.adapter.sendTurn({ threadId, text: "hi" });
      return turnId;
    };
    const reply = () => JSON.parse(readFileSync(join(scratch, "answer.json"), "utf8"));

    afterEach(async () => {
      recorder?.stop();
      await instance?.dispose();
      for (const key of ["FAKE_ACP_MODE", "FAKE_ACP_ASK_ANSWER", "FAKE_ACP_ASK_PARAMS", "FAKE_ACP_ASK_METHOD", "FAKE_ACP_ASK_TIMING"]) delete process.env[key];
      if (scratch) await removeTempDir(scratch);
    });

    it("opens one question card and answers single and multi-select picks by option id", async () => {
      const turnId = await start("t-cursor-ask", { FAKE_ACP_ASK_PARAMS: JSON.stringify(TWO_QUESTIONS) });
      const opened = await recorder.until((e) => e.type === "request.opened");
      expect(opened).toMatchObject({
        requestType: "question",
        tool: "ask_user",
        summary: "Which color? (+1 more question)",
        questions: [
          { question: "Which color?", options: [{ label: "Blue" }, { label: "Green" }] },
          { question: "Which sizes?", multiSelect: true, options: [{ label: "Small" }, { label: "Medium, roomy" }, { label: "Large" }] },
        ],
      });
      // two questions cannot be answered by one flat button
      expect(opened).not.toHaveProperty("choices");
      const outcome = await instance.adapter.respondToRequest("t-cursor-ask", (opened as { requestId: string }).requestId, {
        behavior: "answer",
        message: "The user answered your questions.\n\nQ: Which color?\nA: Green\n\nQ: Which sizes?\nA: Medium, roomy, Large",
      });
      expect(outcome).toBe("answered");
      expect(await recorder.until((e) => e.type === "request.resolved")).toMatchObject({ behavior: "answer", source: "user" });
      await recorder.until((e) => e.type === "turn.completed" && e.turnId === turnId);
      expect(reply()).toEqual({ result: { outcome: { outcome: "answered", answers: [
        { questionId: "color", selectedOptionIds: ["green-id"] },
        { questionId: "sizes", selectedOptionIds: ["m-id", "l-id"] },
      ] } } });
    });

    it("offers flat choices for one question and maps a bare label", async () => {
      await start("t-cursor-ask-flat");
      const opened = await recorder.until((e) => e.type === "request.opened");
      expect(opened).toMatchObject({ summary: "Which color?", choices: ["Blue", "Green"] });
      await instance.adapter.respondToRequest("t-cursor-ask-flat", (opened as { requestId: string }).requestId, { behavior: "answer", message: "Blue" });
      await recorder.until((e) => e.type === "turn.completed");
      expect(reply()).toEqual({ result: { outcome: { outcome: "answered", answers: [{ questionId: "color", selectedOptionIds: ["blue-id"] }] } } });
    });

    it("skips with every answer as the reason when the person typed their own words", async () => {
      await start("t-cursor-ask-own", { FAKE_ACP_ASK_PARAMS: JSON.stringify(TWO_QUESTIONS) });
      const opened = await recorder.until((e) => e.type === "request.opened");
      const outcome = await instance.adapter.respondToRequest("t-cursor-ask-own", (opened as { requestId: string }).requestId, {
        behavior: "answer",
        message: "The user answered your questions.\n\nQ: Which color?\nA: Blue\n\nQ: Which sizes?\nA: Small, one in XXL too",
      });
      expect(outcome).toBe("answered");
      await recorder.until((e) => e.type === "turn.completed");
      expect(reply()).toEqual({ result: { outcome: { outcome: "skipped", reason:
        "The user answered your questions.\n\nQ: Which color?\nA: Blue\n\nQ: Which sizes?\nA: Small, one in XXL too" } } });
    });

    it("cancels the request when the turn settles with the card still open", async () => {
      await start("t-cursor-ask-settle", { FAKE_ACP_ASK_TIMING: "with-result" });
      const opened = await recorder.until((e) => e.type === "request.opened");
      await recorder.until((e) => e.type === "turn.completed");
      expect(await recorder.until((e) => e.type === "request.resolved")).toMatchObject({
        requestId: (opened as { requestId: string }).requestId, behavior: "deny", source: "system",
      });
      for (let i = 0; i < 80 && !existsSync(join(scratch, "answer.json")); i++) await new Promise((resolve) => setTimeout(resolve, 25));
      expect(reply()).toEqual({ result: { outcome: { outcome: "cancelled" } } });
    });

    it("cancels a request that arrives between turns without opening a card", async () => {
      await start("t-cursor-ask-idle", { FAKE_ACP_ASK_TIMING: "after-result" });
      await recorder.until((e) => e.type === "turn.completed");
      for (let i = 0; i < 80 && !existsSync(join(scratch, "answer.json")); i++) await new Promise((resolve) => setTimeout(resolve, 25));
      expect(reply()).toEqual({ result: { outcome: { outcome: "cancelled" } } });
      expect(recorder.events.some((e) => e.type === "request.opened")).toBe(false);
    });

    it("refuses malformed params with invalid params instead of leaving Cursor blocked", async () => {
      await start("t-cursor-ask-bad", { FAKE_ACP_ASK_PARAMS: JSON.stringify({ questions: [{ question: "Which color?", options: ["Blue"] }] }) });
      await recorder.until((e) => e.type === "turn.completed");
      expect(reply()).toMatchObject({ error: { code: -32602 } });
      expect(recorder.events.some((e) => e.type === "request.opened")).toBe(false);
    });

    it("refuses more questions than one card holds instead of answering only some", async () => {
      const seven = Array.from({ length: 7 }, (_, i) => ({ id: `q${i}`, prompt: `Question ${i}?`, options: [{ id: `o${i}`, label: "Yes" }] }));
      await start("t-cursor-ask-many", { FAKE_ACP_ASK_PARAMS: JSON.stringify({ toolCallId: "ask-7", questions: seven }) });
      await recorder.until((e) => e.type === "turn.completed");
      expect(reply()).toMatchObject({ error: { code: -32602, message: "ask needs 1 to 6 distinct questions with question text" } });
      expect(recorder.events.some((e) => e.type === "request.opened")).toBe(false);
    });

    it("refuses two questions with the same text, whose answers a card could not tell apart", async () => {
      const twins = [0, 1].map((i) => ({ id: `q${i}`, prompt: "Which color?", options: [{ id: `o${i}`, label: "Blue" }] }));
      await start("t-cursor-ask-twins", { FAKE_ACP_ASK_PARAMS: JSON.stringify({ toolCallId: "ask-twins", questions: twins }) });
      await recorder.until((e) => e.type === "turn.completed");
      expect(reply()).toMatchObject({ error: { code: -32602 } });
      expect(recorder.events.some((e) => e.type === "request.opened")).toBe(false);
    });

    it("skips an unanswered card after 15 minutes with the no-answer note (#5032)", async () => {
      const timeouts: Array<{ delay: number; cb: () => void }> = [];
      const realSetTimeout = globalThis.setTimeout;
      const realClearTimeout = globalThis.clearTimeout;
      const setSpy = vi.spyOn(globalThis, "setTimeout").mockImplementation(((cb: unknown, delay?: number, ...args: unknown[]) => {
        if (typeof cb === "function" && delay === 15 * 60_000) {
          timeouts.push({ delay: delay!, cb: () => (cb as (...cbArgs: unknown[]) => void)(...args) });
          return 0 as unknown as ReturnType<typeof setTimeout>;
        }
        return realSetTimeout(cb as Parameters<typeof realSetTimeout>[0], delay, ...args);
      }) as unknown as typeof setTimeout);
      const clearSpy = vi.spyOn(globalThis, "clearTimeout").mockImplementation((id) => {
        if (id === 0) return;
        return realClearTimeout(id);
      });
      try {
        await start("t-cursor-ask-timeout");
        const opened = await recorder.until((e) => e.type === "request.opened");
        expect(timeouts.length).toBeGreaterThanOrEqual(1);
        // Fire every 15-minute fail-safe (question card plus any sibling ask
        // timers the harness armed for the same turn).
        for (const entry of timeouts.splice(0)) entry.cb();
        expect(await recorder.until((e) => e.type === "request.resolved" && e.requestId === opened.requestId)).toMatchObject({
          behavior: "deny", source: "timeout",
        });
      } finally {
        setSpy.mockRestore();
        clearSpy.mockRestore();
      }
      await recorder.until((e) => e.type === "turn.completed");
      // the model reads that nobody answered and must not choose; no option is picked
      expect(reply()).toEqual({ result: { outcome: { outcome: "skipped", reason: QUESTION_UNANSWERED_NOTE } } });
    });
  });

  it("keeps going when session/set_model is missing and argv already pinned the model", async () => {
    ensureDirs();
    chmodSync(FAKE_CLI, 0o755);
    process.env.FAKE_ACP_MODE = "no-session-config";
    const instance = await CursorAgentDriver.create({
      instanceId: "cursor-old",
      displayName: "Cursor",
      environment: {},
      enabled: true,
      config: { cli: FAKE_CLI, fullAuto: false },
    });
    const recorder = recordEvents(instance.adapter);
    try {
      await instance.adapter.sendTurn({ threadId: "t-cursor-old", text: "hi", model: "gpt-5.3-codex" });
      const done = await recorder.until((e) => e.type === "turn.completed");
      expect(done).toMatchObject({ type: "turn.completed", ok: true });
    } finally {
      recorder.stop();
      await instance.dispose();
      delete process.env.FAKE_ACP_MODE;
    }
  });
});

describe("resolveCursorAcpModelId", () => {
  // Real payload shape from `session/new` against cursor-agent 2026.08.11.
  const ADVERTISED = [
    { modelId: "default[]", name: "Auto" },
    { modelId: "grok-4.6[effort=high,fast=true]", name: "grok-4.6" },
    { modelId: "gpt-5.3-codex[reasoning=medium,fast=false]", name: "gpt-5.3-codex" },
  ];

  it("maps the argv slug `auto` onto Cursor's `default[]` entry", () => {
    // The bug: `auto` is what --model and `cursor-agent models` call it, and
    // it earns -32602 over ACP because the session only knows `default[]`.
    expect(resolveCursorAcpModelId(ADVERTISED, "auto")).toBe("default[]");
  });

  it("maps a bare slug onto its parameterised id", () => {
    expect(resolveCursorAcpModelId(ADVERTISED, "gpt-5.3-codex")).toBe(
      "gpt-5.3-codex[reasoning=medium,fast=false]",
    );
  });

  it("maps a display name onto its parameterised id", () => {
    expect(
      resolveCursorAcpModelId(
        [{ modelId: "gpt-5.3-codex[reasoning=medium,fast=false]", name: "Codex 5.3" }],
        "Codex 5.3",
      ),
    ).toBe("gpt-5.3-codex[reasoning=medium,fast=false]");
  });

  it("passes an already-parameterised id straight through", () => {
    expect(resolveCursorAcpModelId(ADVERTISED, "grok-4.6[effort=high,fast=true]")).toBe(
      "grok-4.6[effort=high,fast=true]",
    );
  });

  describe("when one base is advertised with and without fast", () => {
    const FAST_FIRST = [
      { modelId: "composer-2.5[fast=true]", name: "Composer 2.5 Fast" },
      { modelId: "composer-2.5[fast=false]", name: "Composer 2.5" },
    ];

    it("resolves the plain slug to the non-fast variant even when fast is listed first", () => {
      expect(resolveCursorAcpModelId(FAST_FIRST, "composer-2.5")).toBe("composer-2.5[fast=false]");
    });

    it("resolves the plain slug to the non-fast variant when it is listed first", () => {
      expect(resolveCursorAcpModelId([...FAST_FIRST].reverse(), "composer-2.5")).toBe(
        "composer-2.5[fast=false]",
      );
    });

    it("resolves the `-fast` slug to the fast=true variant", () => {
      expect(resolveCursorAcpModelId(FAST_FIRST, "composer-2.5-fast")).toBe("composer-2.5[fast=true]");
    });

    it("falls back to the only advertised variant for the plain slug", () => {
      expect(resolveCursorAcpModelId([FAST_FIRST[0]], "composer-2.5")).toBe("composer-2.5[fast=true]");
    });

    it("does not map a `-fast` slug onto a non-fast variant", () => {
      expect(resolveCursorAcpModelId([FAST_FIRST[1]], "composer-2.5-fast")).toBeNull();
    });
  });

  it("returns null when the agent advertised no models, so the caller keeps the argv slug", () => {
    expect(resolveCursorAcpModelId([], "auto")).toBeNull();
  });

  it("returns null for a model this session does not offer", () => {
    expect(resolveCursorAcpModelId(ADVERTISED, "no-such-model")).toBeNull();
  });

  describe("effort slugs from `cursor-agent models`", () => {
    // Real payload shape from `session/new` against cursor-agent 2026.09.28:
    // one variant per base, and set_model refuses any other parameters.
    const ADVERTISED_EFFORT = [
      { modelId: "default[]", name: "Auto" },
      { modelId: "grok-4.7[context=256k,reasoning_effort=high,fast=true]", name: "grok-4.7" },
      { modelId: "grok-4.6[effort=high,fast=true]", name: "grok-4.6" },
      { modelId: "gpt-5.3-codex[reasoning=medium,fast=false]", name: "gpt-5.3-codex" },
      { modelId: "composer-2.5[fast=false]", name: "Composer 2.5" },
    ];

    it("maps an effort slug onto the variant with that effort", () => {
      // The bug: this slug matched nothing, set_model refused it and the bot ran on Auto.
      expect(matchCursorAcpModel(ADVERTISED_EFFORT, "grok-4.7-high-fast")).toEqual({
        modelId: "grok-4.7[context=256k,reasoning_effort=high,fast=true]",
        exact: true,
      });
      expect(resolveCursorAcpModelId(ADVERTISED_EFFORT, "grok-4.6-high-fast")).toBe("grok-4.6[effort=high,fast=true]");
      expect(resolveCursorAcpModelId(ADVERTISED_EFFORT, "gpt-5.3-codex-medium")).toBe(
        "gpt-5.3-codex[reasoning=medium,fast=false]",
      );
    });

    it("settles for the advertised variant of the base and marks it inexact", () => {
      expect(matchCursorAcpModel(ADVERTISED_EFFORT, "grok-4.7-medium-fast")).toEqual({
        modelId: "grok-4.7[context=256k,reasoning_effort=high,fast=true]",
        exact: false,
      });
      expect(matchCursorAcpModel(ADVERTISED_EFFORT, "grok-4.7-high")).toEqual({
        modelId: "grok-4.7[context=256k,reasoning_effort=high,fast=true]",
        exact: false,
      });
    });

    it("does not map a `-fast` effort slug onto a non-fast variant", () => {
      expect(matchCursorAcpModel(ADVERTISED_EFFORT, "composer-2.5-high-fast")).toBeNull();
    });

    it("returns null for an effort slug of a base this session does not offer", () => {
      expect(matchCursorAcpModel(ADVERTISED_EFFORT, "no-such-model-high-fast")).toBeNull();
    });
  });
});

describe("cursor ACP model namespace (NS: set_model wiring)", () => {
  // upstream #5809: a reused session already on the id rejects a second set_model.
  it("does not reselect a session already on the parameterised id, and still spawns with the argv slug", async () => {
    ensureDirs();
    chmodSync(FAKE_CLI, 0o755);
    const scratch = mkdtempSync(join(tmpdir(), "omb-cursor-acpid-"));
    const dump = join(scratch, "dump.json");
    process.env.FAKE_ACP_DUMP = dump;
    // What cursor-agent 2026.08.11 really advertises: `auto` is `default[]`.
    process.env.FAKE_ACP_SESSION_MODELS = "default[]|Auto,gpt-5.3-codex[reasoning=medium,fast=false]|gpt-5.3-codex";

    const instance = await CursorAgentDriver.create({
      instanceId: "cursor-acpid",
      displayName: "Cursor",
      environment: {},
      enabled: true,
      config: { cli: FAKE_CLI, fullAuto: false },
    });
    const recorder = recordEvents(instance.adapter);
    try {
      await instance.adapter.sendTurn({ threadId: "t-cursor-acpid", text: "hi", model: "auto" });
      await recorder.until((e) => e.type === "turn.completed");
      // The session already reports currentModelId default[], which is what `auto` resolves to.
      expect(existsSync(`${dump}.config.json`)).toBe(false);
      // argv keeps the CLI slug — the two namespaces stay separate.
      expect(JSON.parse(readFileSync(dump, "utf8")).argv).toEqual(["--approve-mcps", "--model", "auto", "acp"]);
    } finally {
      recorder.stop();
      await instance.dispose();
      delete process.env.FAKE_ACP_SESSION_MODELS;
      // the dir goes with it: a stale FAKE_ACP_DUMP makes the *next* test's
      // fake CLI die on ENOENT, which reads as an unrelated driver failure.
      delete process.env.FAKE_ACP_DUMP;
      await removeTempDir(scratch);
    }
  });

  it("declares the parameterized picker and turns Fast off for a plain slug, on for a -fast slug", async () => {
    ensureDirs();
    chmodSync(FAKE_CLI, 0o755);
    const scratch = mkdtempSync(join(tmpdir(), "sagax-cursor-fast-"));
    const dump = join(scratch, "dump.json");
    process.env.FAKE_ACP_DUMP = dump;
    process.env.FAKE_ACP_CURSOR_FAST = "1";
    process.env.FAKE_ACP_SESSION_MODELS = "default[]|Auto,composer-2.5|Composer 2.5";

    const instance = await CursorAgentDriver.create({
      instanceId: "cursor-fast",
      displayName: "Cursor",
      environment: {},
      enabled: true,
      config: { cli: FAKE_CLI, fullAuto: false },
    });
    const recorder = recordEvents(instance.adapter);
    try {
      for (const [model, fast] of [["composer-2.5", "false"], ["composer-2.5-fast", "true"]]) {
        const turn = await instance.adapter.sendTurn({ threadId: `t-cursor-${model}`, text: "hi", model });
        expect(await recorder.until((e) => e.type === "turn.completed" && e.turnId === turn.turnId)).toMatchObject({ ok: true });
        expect(JSON.parse(readFileSync(`${dump}.config.json`, "utf8"))).toEqual([
          { method: "session/set_model", params: { sessionId: expect.any(String), modelId: "composer-2.5" } },
          { method: "session/set_config_option", params: { sessionId: expect.any(String), configId: "fast", value: fast } },
        ]);
      }
    } finally {
      recorder.stop();
      await instance.dispose();
      delete process.env.FAKE_ACP_CURSOR_FAST;
      delete process.env.FAKE_ACP_SESSION_MODELS;
      delete process.env.FAKE_ACP_DUMP;
      await removeTempDir(scratch);
    }
  });

  it("fails the turn before prompting when Cursor keeps Fast on after being asked to turn it off", async () => {
    ensureDirs();
    chmodSync(FAKE_CLI, 0o755);
    const scratch = mkdtempSync(join(tmpdir(), "sagax-cursor-fast-stuck-"));
    const dump = join(scratch, "dump.json");
    process.env.FAKE_ACP_DUMP = dump;
    process.env.FAKE_ACP_CURSOR_FAST = "stuck";
    process.env.FAKE_ACP_SESSION_MODELS = "default[]|Auto,composer-2.5|Composer 2.5";

    const instance = await CursorAgentDriver.create({
      instanceId: "cursor-fast-stuck",
      displayName: "Cursor",
      environment: {},
      enabled: true,
      config: { cli: FAKE_CLI, fullAuto: false },
    });
    const recorder = recordEvents(instance.adapter);
    try {
      const turn = await instance.adapter.sendTurn({ threadId: "t-cursor-fast-stuck", text: "hi", model: "composer-2.5" });
      expect(await recorder.until((e) => e.type === "turn.completed" && e.turnId === turn.turnId)).toMatchObject({ ok: false });
      expect(JSON.stringify(recorder.events)).toContain('Cursor did not confirm Fast off (fast is \\"true\\")');
      expect(recorder.events.some((e) => e.type === "content.delta")).toBe(false);
    } finally {
      recorder.stop();
      await instance.dispose();
      delete process.env.FAKE_ACP_CURSOR_FAST;
      delete process.env.FAKE_ACP_SESSION_MODELS;
      delete process.env.FAKE_ACP_DUMP;
      await removeTempDir(scratch);
    }
  });

  it("completes the turn when set_model answers -32602 and says which model runs instead", async () => {
    ensureDirs();
    chmodSync(FAKE_CLI, 0o755);
    process.env.FAKE_ACP_MODE = "set-model-invalid-params";
    process.env.FAKE_ACP_SESSION_MODELS = "default[]|Auto,gpt-5.3-codex[reasoning=medium,fast=false]|gpt-5.3-codex";
    const instance = await CursorAgentDriver.create({
      instanceId: "cursor-invalid",
      displayName: "Cursor",
      environment: {},
      enabled: true,
      config: { cli: FAKE_CLI, fullAuto: false },
    });
    const recorder = recordEvents(instance.adapter);
    try {
      await instance.adapter.sendTurn({ threadId: "t-cursor-invalid", text: "hi", model: "gpt-5.3-codex" });
      const done = await recorder.until((e) => e.type === "turn.completed");
      // Previously this threw and failed a turn that would have run correctly.
      expect(done).toMatchObject({ type: "turn.completed", ok: true });
      // Current CLIs ignore argv `--model` in ACP sessions, so the session
      // stays on the model it started with; silence here hid that.
      expect(recorder.events.filter((e) => e.type === "runtime.notice")).toEqual([
        expect.objectContaining({ message: expect.stringContaining("did not accept gpt-5.3-codex in this session, so it runs Auto") }),
      ]);
    } finally {
      recorder.stop();
      await instance.dispose();
      delete process.env.FAKE_ACP_MODE;
      delete process.env.FAKE_ACP_SESSION_MODELS;
    }
  });

  it("does not pin a model the session already accepted, so a repeated setter is not rejected", async () => {
    ensureDirs();
    chmodSync(FAKE_CLI, 0o755);
    process.env.FAKE_ACP_MODE = "set-model-invalid-after-first";
    process.env.FAKE_ACP_SESSION_MODELS = "default[]|Auto,grok-4.7[reasoning_effort=high,fast=true]|Grok";
    const instance = await CursorAgentDriver.create({
      instanceId: "cursor-pooled-rejection", displayName: "Cursor", environment: {}, enabled: true,
      config: { cli: FAKE_CLI, fullAuto: false },
    });
    const recorder = recordEvents(instance.adapter);
    try {
      for (const text of ["first", "second"]) {
        const turn = await instance.adapter.sendTurn({ threadId: "t-cursor-pooled-rejection", text, model: "grok-4.7-high-fast" });
        expect(await recorder.until((e) => e.type === "turn.completed" && e.turnId === turn.turnId)).toMatchObject({ ok: true });
      }
      expect(recorder.events.filter((e) => e.type === "runtime.notice")).toEqual([]);
    } finally {
      recorder.stop();
      await instance.dispose();
      delete process.env.FAKE_ACP_MODE;
      delete process.env.FAKE_ACP_SESSION_MODELS;
    }
  });

  it("sets the advertised variant for an effort slug and says when it differs", async () => {
    ensureDirs();
    chmodSync(FAKE_CLI, 0o755);
    const scratch = mkdtempSync(join(tmpdir(), "omb-cursor-effort-"));
    const dump = join(scratch, "dump.json");
    process.env.FAKE_ACP_DUMP = dump;
    process.env.FAKE_ACP_SESSION_MODELS = "default[]|Auto,grok-4.7[context=256k,reasoning_effort=high,fast=true]|grok-4.7";

    const instance = await CursorAgentDriver.create({
      instanceId: "cursor-effort",
      displayName: "Cursor",
      environment: {},
      enabled: true,
      config: { cli: FAKE_CLI, fullAuto: false },
    });
    const recorder = recordEvents(instance.adapter);
    try {
      await instance.adapter.sendTurn({ threadId: "t-cursor-effort", text: "hi", model: "grok-4.7-medium-fast" });
      await recorder.until((e) => e.type === "turn.completed");
      const applied = JSON.parse(readFileSync(`${dump}.config.json`, "utf8"));
      expect(applied).toEqual([
        {
          method: "session/set_model",
          params: { sessionId: "fake-acp-session", modelId: "grok-4.7[context=256k,reasoning_effort=high,fast=true]" },
        },
      ]);
      expect(recorder.events.filter((e) => e.type === "runtime.notice")).toEqual([
        expect.objectContaining({
          message: expect.stringContaining("rather than grok-4.7-medium-fast"),
        }),
      ]);
      const second = await instance.adapter.sendTurn({ threadId: "t-cursor-effort", text: "again", model: "grok-4.7-medium-fast" });
      expect(await recorder.until((e) => e.type === "turn.completed" && e.turnId === second.turnId)).toMatchObject({ ok: true });
      expect(JSON.parse(readFileSync(`${dump}.config.json`, "utf8"))).toEqual(applied);
      expect(recorder.events.filter((e) => e.type === "runtime.notice")).toHaveLength(1);
    } finally {
      recorder.stop();
      await instance.dispose();
      delete process.env.FAKE_ACP_SESSION_MODELS;
      delete process.env.FAKE_ACP_DUMP;
      await removeTempDir(scratch);
    }
  });
});

it("mounts team tools over authenticated HTTP and replaces the session when their credentials change", async () => {
  ensureDirs();
  chmodSync(FAKE_CLI, 0o755);
  const scratch = mkdtempSync(join(tmpdir(), "cursor-http-"));
  const dump = join(scratch, "dump.json");
  const instance = await CursorAgentDriver.create({
    instanceId: "cursor-http", displayName: "Cursor", enabled: true, config: { cli: FAKE_CLI, fullAuto: false },
    environment: { CURSOR_API_KEY: "fixture-key", FAKE_ACP_DUMP: dump, FAKE_ACP_MCP_TRANSPORTS: "http" },
  });
  const events = recordEvents(instance.adapter);
  const proxy = `
    const { createInterface } = require('node:readline');
    createInterface({ input: process.stdin }).on('line', line => {
      const { id, method } = JSON.parse(line);
      if (id === undefined) return;
      const result = method === 'tools/list' ? { tools: [{ name: 'list_bots', inputSchema: { type: 'object' } }] } : {};
      console.log(JSON.stringify({ jsonrpc: '2.0', id, result }));
    });`;
  const ask = async (token: string) => {
    const { turnId } = await instance.adapter.sendTurn({
      threadId: "cursor-chat", cwd: scratch, text: "Hello", approvalMode: "ask", resumeCursor: "fake-acp-session",
      integrations: {
        agents: { command: process.execPath, args: ["-e", proxy], env: { SAGAX_COMMS_TOKEN: token } },
        custom: { notes: { command: process.execPath, args: ["-e", proxy], env: {} } },
      },
    });
    await events.until((event) => event.type === "turn.completed" && event.turnId === turnId);
    const [agents, custom] = JSON.parse(readFileSync(`${dump}.mcp.json`, "utf8"));
    expect(agents).toMatchObject({ name: "agents", type: "http" });
    expect(custom).toMatchObject({ name: "notes", command: process.execPath });
    expect(agents.env).toBeUndefined();
    return { agents, proc: JSON.parse(readFileSync(dump, "utf8")) };
  };
  try {
    const first = await ask("fixture-one");
    const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    expect((await fetch(first.agents.url, { method: "POST", body })).status).toBe(401);
    const headers = Object.fromEntries(first.agents.headers.map(({ name, value }: { name: string; value: string }) => [name, value]));
    const response = await fetch(first.agents.url, { method: "POST", headers, body });
    expect(await response.json()).toMatchObject({ result: { tools: [{ name: "list_bots" }] } });
    expect(first.proc.argv).toEqual(["--approve-mcps", "acp"]);
    const second = await ask("fixture-two");
    expect(second.proc.pid).not.toBe(first.proc.pid);
    expect(second.agents.headers).not.toEqual(first.agents.headers);
  } finally {
    events.stop();
    await instance.dispose();
    await removeTempDir(scratch);
  }
});

async function withCursorHttpTools(run: (fixture: {
  start: () => Promise<void>;
  cancel: () => Promise<void>;
  call: (mount: string, tool: string) => Promise<{ result?: unknown; error?: { message: string } }>;
  scratch: string;
}) => Promise<void>) {
  ensureDirs();
  chmodSync(FAKE_CLI, 0o755);
  const scratch = mkdtempSync(join(tmpdir(), "cursor-http-tools-"));
  const dump = join(scratch, "dump.json");
  const rpcLog = join(scratch, "rpc.json");
  const instance = await CursorAgentDriver.create({
    instanceId: "cursor-http-tools", displayName: "Cursor", enabled: true, config: { cli: FAKE_CLI, fullAuto: false },
    environment: { CURSOR_API_KEY: "fixture-key", FAKE_ACP_DUMP: dump, FAKE_ACP_RPC_DUMP: rpcLog, FAKE_ACP_MODE: "hang", FAKE_ACP_MCP_TRANSPORTS: "http" },
  });
  const events = recordEvents(instance.adapter);
  const threadId = "cursor-http-tools";
  const proxy = {
    command: process.execPath,
    args: ["-e", `
      const { existsSync, writeFileSync } = require('node:fs');
      const { join } = require('node:path');
      const scratch = process.argv[1];
      const release = join(scratch, 'release');
      const { createInterface } = require('node:readline');
      createInterface({ input: process.stdin }).on('line', async line => {
        const { id, method, params } = JSON.parse(line);
        if (id === undefined) return;
        let result = {};
        if (method === 'tools/list') {
          writeFileSync(join(scratch, 'discovering'), '');
          while (!existsSync(release)) await new Promise(resolve => setTimeout(resolve, 10));
          result = { tools: ['capture', 'hold'].map(name => ({ name, inputSchema: { type: 'object' } })) };
        }
        if (method === 'tools/call') {
          writeFileSync(join(scratch, 'called'), '');
          if (params.name === 'hold') return;
          result = { content: [{ type: 'image', mimeType: 'image/png', data: 'A'.repeat(3 * 1024 * 1024) }] };
        }
        console.log(JSON.stringify({ jsonrpc: '2.0', id, result }));
      });
    `, scratch],
    env: {},
  };
  let turnId: string;
  let prompts = 0;
  const start = async () => {
    ({ turnId } = await instance.adapter.sendTurn({
      threadId, cwd: scratch, text: "Hello", approvalMode: "ask", resumeCursor: "fake-acp-session",
      integrations: { browser: proxy, localComputer: proxy },
    }));
    prompts += 1;
    await vi.waitFor(() => {
      const methods = JSON.parse(readFileSync(rpcLog, "utf8")) as string[];
      expect(methods.filter((method) => method === "session/prompt")).toHaveLength(prompts);
    });
  };
  const cancel = async () => {
    await instance.adapter.interruptTurn(threadId);
    expect(await events.until((event) => event.type === "turn.completed" && event.turnId === turnId))
      .toMatchObject({ stopReason: "cancelled" });
  };
  const call = async (mount: string, tool: string) => {
    const servers = JSON.parse(readFileSync(`${dump}.mcp.json`, "utf8")) as Array<{
      name: string; url: string; headers: Array<{ name: string; value: string }>;
    }>;
    const server = servers.find(({ name }) => name === mount)!;
    const response = await fetch(server.url, {
      method: "POST",
      headers: Object.fromEntries(server.headers.map(({ name, value }) => [name, value])),
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: tool } }),
      signal: AbortSignal.timeout(3_000),
    });
    const event = (await response.text()).split("\n").find((line) => line.startsWith("data: "))!;
    return JSON.parse(event.slice("data: ".length));
  };
  try {
    await run({ start, cancel, call, scratch });
  } finally {
    events.stop();
    await instance.dispose();
    await removeTempDir(scratch);
  }
}

it.each(["browser", "computer"])("relays large images from the %s HTTP mount", async (mount) => {
  await withCursorHttpTools(async ({ start, call, scratch }) => {
    writeFileSync(join(scratch, "release"), "");
    await start();
    const reply = await call(mount, "capture");
    expect(reply.error).toBeUndefined();
    const result = reply.result as { content: Array<{ type: string; data: string }> };
    expect(result.content[0].type).toBe("image");
    expect(result.content[0].data).toHaveLength(3 * 1024 * 1024);
  });
});

it("does not forward a computer HTTP call when its turn is cancelled during discovery", async () => {
  await withCursorHttpTools(async ({ start, cancel, call, scratch }) => {
    await start();
    const pending = call("computer", "capture");
    // The request is waiting on the proxy's first tools/list.
    await vi.waitFor(() => expect(existsSync(join(scratch, "discovering"))).toBe(true));
    await cancel();
    await start();
    writeFileSync(join(scratch, "release"), "");
    const reply = await pending;
    expect(existsSync(join(scratch, "called"))).toBe(false);
    expect(reply.error).toMatchObject({ message: "The tool session has no active turn." });
    expect((await call("computer", "capture")).error).toBeUndefined();
  });
});

it("aborts a running computer HTTP call and reconnects on the next turn", async () => {
  await withCursorHttpTools(async ({ start, cancel, call, scratch }) => {
    writeFileSync(join(scratch, "release"), "");
    await start();
    const pending = call("computer", "hold");
    await vi.waitFor(() => expect(existsSync(join(scratch, "called"))).toBe(true));
    await cancel();
    expect((await pending).error).toBeDefined();
    await start();
    expect((await call("computer", "capture")).error).toBeUndefined();
  });
});

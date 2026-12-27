// pi driver contract tests, run against the scripted fake `pi` CLI in
// server/testing/fake-pi-cli.ts: parse the live catalog, normalize a full
// RPC turn into canonical events, ride the toolUse→end_turn auto-continue,
// broker a permission ask, and report availability from `pi --version`.
//
// The fake CLI is a shebang script Windows cannot exec directly; spawnCli
// resolves it to `node <script>`, so these run everywhere.
// When the pi CLI is on PATH, two describes talk to it in a throwaway home.
// One only asks get_state. The other records the model request through a
// local stub. Both are skipped when the CLI is absent, which is CI.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ensureDirs, NATIVE_DIR } from "../config.ts";
import type { ProviderInstance } from "../contracts.ts";
import { recordEvents, type EventRecorder } from "../testing/events.ts";
import { redactSecretsInText } from "../redact.ts";
import { encodeInjectId, localHost } from "./local-inject.ts";
import { VOLATILE_SECTIONS_NOTE_PREFIX } from "./prompt-split.ts";
import { sagaxInternalSelfAnswers } from "../sagax-internal-tools.ts";
import {
  applyPiLocalCatalog,
  markSharedPrompt,
  piNewestSessionFile,
  piSessionDirName,
  writePiSession,
  buildMcpServers,
  piGatedMcpInput,
  piGatedMcpTool,
  piResumableSession,
  piSearchedCall,
  dropPiStandby,
  settledPiStandby,
  takePiStandby,
  withWarmTokens,
  decodePiFrame,
  ensurePiInjectModel,
  fetchPiModels,
  parsePiCatalog,
  PiDriver,
  PiRpcChunks,
  piLineReader,
  preferPiInjectRows,
  splitPiModel,
  updatePiModelCatalog,
} from "./pi.ts";
import { STABLE_END_MARKER } from "./pi-mcp-extension.ts";
import { SPAWNED_PROXIES } from "../proxy-paths.ts";
import { resetPiExtensionFailures } from "./pi-extension-failures.ts";
import { PI_CLOSE_GRACE_MS } from "./pi-send-rpc.ts";

const FAKE_CLI = join(dirname(fileURLToPath(import.meta.url)), "..", "testing", "fake-pi-cli.ts");
const MODELS_LINE =
  '{"type":"response","command":"get_available_models","success":true,"data":{"models":[{"provider":"ollama-cloud","id":"glm-5.2","name":"glm-5.2"},{"provider":"openai","id":"gpt-4o","name":"GPT-4o"}]}}';

describe("parsePiCatalog", () => {
  it("turns a get_available_models response into custom composite-id options", () => {
    const catalog = parsePiCatalog(MODELS_LINE + "\n");
    expect(catalog.default).toBe("ollama-cloud/glm-5.2");
    expect(catalog.options).toEqual([
      { id: "ollama-cloud/glm-5.2", label: "glm-5.2", custom: true, provider: "ollama-cloud" },
      { id: "openai/gpt-4o", label: "GPT-4o", custom: true, provider: "openai" },
    ]);
  });

  it("uses the fallback default when the response omits one and a settings file is absent", () => {
    const catalog = parsePiCatalog(MODELS_LINE + "\n", "openai/gpt-4o");
    expect(catalog.default).toBe("openai/gpt-4o");
  });

  it("reports the provider so BYOK duplicates of one model stay distinguishable", () => {
    const line =
      '{"type":"response","command":"get_available_models","success":true,"data":{"models":[' +
      '{"provider":"zai","id":"glm-5.3","name":"GLM-5.3"},' +
      '{"provider":"nous","id":"glm-5.3","name":"GLM-5.3"}]}}\n';
    const catalog = parsePiCatalog(line);
    expect(catalog.options.map((o) => [o.id, o.provider])).toEqual([
      ["zai/glm-5.3", "zai"],
      ["nous/glm-5.3", "nous"],
    ]);
  });

  it("keeps an empty catalog when the probe fails or reports no models", () => {
    expect(parsePiCatalog("not json\n")).toEqual({ default: "", options: [] });
    expect(parsePiCatalog('{"type":"response","command":"get_available_models","success":false}\n')).toEqual({
      default: "",
      options: [],
    });
    expect(
      parsePiCatalog('{"type":"response","command":"get_available_models","success":true,"data":{"models":[]}}\n'),
    ).toEqual({ default: "", options: [] });
  });

  it("ignores non-response lines (pi emits TUI bookkeeping on stdout too)", () => {
    const stdout =
      '{"type":"extension_ui_request","id":"x","method":"setStatus","statusKey":"loops"}\n' + MODELS_LINE + "\n";
    const catalog = parsePiCatalog(stdout);
    expect(catalog.options).toHaveLength(2);
  });
});

describe("PiRpcChunks", () => {
  /** Split one JSON frame into two `rpc_chunk` frames around `at`. */
  const split = (json: string, at: number, chunkId = "c1") => {
    const bytes = Buffer.from(json, "utf8");
    const data = (start: number, end: number) => bytes.subarray(start, end).toString("base64");
    return [
      { type: "rpc_chunk", chunkId, index: 0, count: 2, byteLength: bytes.length, data: data(0, at) },
      { type: "rpc_chunk", chunkId, index: 1, count: 2, byteLength: bytes.length, data: data(at, bytes.length) },
    ];
  };

  it("reassembles a split frame and passes plain frames through", () => {
    const chunks = new PiRpcChunks();
    const json = JSON.stringify({ type: "turn_end", usage: { input: 1, output: 2 } });
    const [head, tail] = split(json, 7);
    expect(decodePiFrame(JSON.stringify(head), chunks)).toBeNull();
    expect(decodePiFrame(JSON.stringify(tail), chunks)).toEqual({ type: "turn_end", usage: { input: 1, output: 2 } });
    expect(decodePiFrame(JSON.stringify({ type: "agent_end" }), chunks)).toEqual({ type: "agent_end" });
  });

  it.each([
    ["a mismatched count", { count: 3 }],
    ["a mismatched byteLength", { byteLength: 1 }],
    ["a skipped index", { index: 2 }],
  ])("drops the sequence on %s and recovers on the next one", (_label, overrides) => {
    const chunks = new PiRpcChunks();
    const json = JSON.stringify({ type: "turn_end" });
    const [head, tail] = split(json, 4);
    expect(decodePiFrame(JSON.stringify(head), chunks)).toBeNull();
    expect(decodePiFrame(JSON.stringify({ ...tail, ...overrides }), chunks)).toBeNull();
    // The broken sequence is forgotten: a fresh one still assembles.
    const [head2, tail2] = split(json, 4, "c2");
    expect(decodePiFrame(JSON.stringify(head2), chunks)).toBeNull();
    expect(decodePiFrame(JSON.stringify(tail2), chunks)).toEqual({ type: "turn_end" });
  });

  it("ignores single-chunk, incomplete and non-JSON frames", () => {
    const chunks = new PiRpcChunks();
    expect(decodePiFrame(JSON.stringify({ type: "rpc_chunk", chunkId: "c", index: 0, count: 1, byteLength: 2, data: "e30=" }), chunks)).toBeNull();
    expect(decodePiFrame(JSON.stringify({ type: "rpc_chunk", chunkId: "c", index: 0, count: 2, byteLength: 2 }), chunks)).toBeNull();
    expect(decodePiFrame("not json", chunks)).toBeNull();
  });

  it("does not return a frame whose reassembled bytes are not JSON", () => {
    const chunks = new PiRpcChunks();
    const [head, tail] = split("not json at all", 4);
    expect(decodePiFrame(JSON.stringify(head), chunks)).toBeNull();
    expect(decodePiFrame(JSON.stringify(tail), chunks)).toBeNull();
  });

  it("rejects empty, oversized and too-many pieces without keeping the sequence", () => {
    const piece = (overrides: Record<string, unknown>) =>
      JSON.stringify({ type: "rpc_chunk", chunkId: "c", index: 0, count: 2, byteLength: 2, data: "e30=", ...overrides });
    const oversized = "A".repeat(Math.ceil(PiRpcChunks.MAX_PIECE_BYTES / 3) * 4 + 4);
    for (const overrides of [{ data: "" }, { data: "=" }, { data: oversized }, { count: PiRpcChunks.MAX_COUNT + 1 }]) {
      const chunks = new PiRpcChunks();
      expect(decodePiFrame(piece(overrides), chunks)).toBeNull();
      // the follow-up piece ("{}", which would complete the frame) finds no sequence to join
      expect(decodePiFrame(piece({ ...overrides, index: 1, data: "e30=" }), chunks)).toBeNull();
    }
  });
});

describe("piLineReader", () => {
  it("drops a line longer than the frame cap and resumes at the next newline", () => {
    const lines: string[] = [];
    const read = piLineReader((line) => void lines.push(line));
    read('{"a":1}\n');
    read("x".repeat(PiRpcChunks.MAX_BYTES + 1));
    read('{"type":"forged"}\n\n{"b":2}\n');
    expect(lines).toEqual(['{"a":1}', '{"b":2}']);
  });
});

describe("piGatedMcpTool", () => {
  const mounted = { data: {}, perspicax_owner: {}, "my-mail": {} };
  it("names the tool of the extension's own gated confirm, like the other engines", () => {
    expect(piGatedMcpTool("Allow data:data_sql?", mounted)).toBe("data__data_sql");
    expect(piGatedMcpTool("Allow perspicax_owner:claim?", mounted)).toBe("perspicax_owner__claim");
    expect(piGatedMcpTool("Allow my-mail:send-draft?", mounted)).toBe("my-mail__send-draft");
  });
  it("names nothing for an unmounted server, another title or a question", () => {
    for (const title of ["Allow other:x?", "Allow data:data_sql", "allow data:data_sql?", "Allow data:data sql?", "Allow click on your computer?", "Allow data:data_sql?\nmore", undefined, 7]) {
      expect(piGatedMcpTool(title, mounted)).toBeUndefined();
    }
    expect(piGatedMcpTool("Allow data:data_sql?", null)).toBeUndefined();
  });
});

describe("piGatedMcpInput", () => {
  it("passes the extension's JSON, reads its no-argument line as {}, and never turns a missing or cut message into no arguments", () => {
    expect(piGatedMcpInput('{"sql":"select 1"}', "data__data_sql")).toBe('{"sql":"select 1"}');
    expect(piGatedMcpInput("Run data:data_show", "data__data_show")).toBe("{}");
    expect(piGatedMcpInput("Run s:a__b", "s__a__b")).toBe("{}");
    expect(piGatedMcpInput("Run data:other", "data__data_show")).toBe("Run data:other");
    expect(piGatedMcpInput('{"sql":"select * from read_csv(', "data__data_sql")).toBe('{"sql":"select * from read_csv(');
    expect(piGatedMcpInput(undefined, "data__data_sql")).toBe("(arguments not shown)");
    expect(piGatedMcpInput("", "data__data_sql")).toBe("(arguments not shown)");
  });
  it("keeps a confined Data call with unshown arguments on its card (sagax-internal-tools)", () => {
    for (const message of [undefined, "", '{"sql":"attach \'x\''] as const) {
      expect(sagaxInternalSelfAnswers("data__data_sql", piGatedMcpInput(message, "data__data_sql"), ["/w"], true)).toBe(false);
    }
  });
});

describe("piSearchedCall (#1276)", () => {
  const searched = new Set(["ops"]);
  it("reads call_tool on a searched server as the tool it runs", () => {
    expect(piSearchedCall("ops__call_tool", JSON.stringify({ name: "update_record", arguments: { id: 7 } }), searched))
      .toEqual({ mcpTool: "ops__update_record", input: JSON.stringify({ id: 7 }) });
  });

  it("refuses a call_tool card that names no tool it can read, and leaves any other card", () => {
    expect(piSearchedCall("ops__call_tool", "{\"name\": \"update_rec", searched).refused).toBeTruthy();
    expect(piSearchedCall("ops__call_tool", "{}", searched).refused).toBeTruthy();
    expect(piSearchedCall("ops__get_record", "{}", searched)).toEqual({ mcpTool: "ops__get_record", input: "{}" });
    expect(piSearchedCall("other__call_tool", "{}", searched)).toEqual({ mcpTool: "other__call_tool", input: "{}" });
  });
});

describe("piGatedMcpTool names a searched call's target (#1276)", () => {
  it("admits every name a searched call can run", () => {
    expect(piGatedMcpTool("Allow ops:records.update?", { ops: {} })).toBe("ops__records.update");
    expect(piGatedMcpTool("Allow ops:v2:update?", { ops: {} })).toBe("ops__v2:update");
  });
});

describe("piResumableSession (#1276): a person never resumes another person's session", () => {
  const root = join(tmpdir(), "demo-pi-homes");
  const homeA = join(root, "principals", "pr_a", "piAgent-key");
  const homeB = join(root, "principals", "pr_b", "piAgent-key");
  const sessionA = join(homeA, "sessions", "--work--", "a.jsonl");
  it("resumes a session of the turn's own pi home", () => {
    expect(piResumableSession(sessionA, homeA)).toBe(sessionA);
  });
  it("never one outside it, however it is spelled", () => {
    expect(piResumableSession(sessionA, homeB)).toBeNull();
    expect(piResumableSession(join(homeB, "sessions", "..", "..", "..", "pr_a", "piAgent-key", "sessions", "a.jsonl"), homeB)).toBeNull();
    expect(piResumableSession(join(homeB, "sessions-other", "a.jsonl"), homeB)).toBeNull();
    expect(piResumableSession(join(root, "default", "sessions", "a.jsonl"), homeB)).toBeNull();
  });
  it("keeps a solo cursor as it is, and reads no cursor as none", () => {
    expect(piResumableSession("/fake/pi-session-1.json", undefined)).toBe("/fake/pi-session-1.json");
    expect(piResumableSession(undefined, homeA)).toBeNull();
    expect(piResumableSession("", undefined)).toBeNull();
  });
});

describe("piNewestSessionFile (#8283): the session an older pi cannot name", () => {
  it("returns only a session file written at or after the turn", () => {
    const root = mkdtempSync(join(tmpdir(), "demo-pi-newest-"));
    const stale = writePiSession(root, "/work");
    const past = Date.now() / 1000 - 60;
    utimesSync(stale, past, past);
    const later = join(dirname(stale), "zz-later.jsonl");
    writeFileSync(later, JSON.stringify({ type: "session", version: 3 }) + "\n");
    // the newest file of the folder is this turn's session
    expect(piNewestSessionFile(root, "/work", Date.now() - 5_000)).toBe(later);
    // every file older than the turn belongs to an earlier conversation
    expect(piNewestSessionFile(root, "/work", Date.now() + 60_000)).toBeNull();
    // another folder is never read
    expect(piNewestSessionFile(root, "/elsewhere", Date.now() - 5_000)).toBeNull();
  });
});

/** CI does not install the pi CLI. The fake below encodes the same contract:
 * a persisted session names its file from get_state before the file exists,
 * and --no-session names none. Skipped when `pi` is not on PATH. */
function piCliOnPath(): boolean {
  const found = spawnSync("pi", ["--version"], { encoding: "utf8", timeout: 8_000, stdio: "pipe" });
  return found.status === 0;
}

function askPi(args: string[], home: string, agentDir: string): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const child = spawn("pi", args, {
      cwd: home,
      env: { ...process.env, HOME: home, PI_CODING_AGENT_DIR: agentDir, NO_COLOR: "1" },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let buf = "";
    const timer = setTimeout(() => { child.kill("SIGKILL"); reject(new Error("pi get_state timed out")); }, 20_000);
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      buf += chunk;
      const lines = buf.split("\n");
      buf = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.trim()) continue;
        let frame: { type?: string; command?: string; data?: Record<string, unknown> };
        try { frame = JSON.parse(line); } catch { continue; }
        if (frame.type === "response" && frame.command === "get_state") {
          clearTimeout(timer);
          child.kill("SIGKILL");
          resolve(frame.data ?? {});
        }
      }
    });
    child.on("error", (err) => { clearTimeout(timer); reject(err); });
    child.stdin.write(`${JSON.stringify({ type: "get_state" })}\n`);
  });
}

describe.skipIf(!piCliOnPath())("pi get_state names only a persisted session", () => {
  it("names the session file before it exists, and --no-session names none", async () => {
    const home = mkdtempSync(join(tmpdir(), "demo-pi-rpc-"));
    const agentDir = join(home, "agent");
    mkdirSync(agentDir);
    try {
      const named = await askPi(["--mode", "rpc"], home, agentDir);
      const sessionFile = named.sessionFile;
      expect(typeof sessionFile).toBe("string");
      expect(String(sessionFile).startsWith(agentDir)).toBe(true);
      expect(existsSync(String(sessionFile))).toBe(false);
      const memory = await askPi(["--mode", "rpc", "--no-session"], home, agentDir);
      expect(memory.sessionFile == null).toBe(true);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  }, 45_000);
});

type DemoModelBody = { stream?: boolean; messages?: Array<{ role?: string; content?: unknown }> };

/** A local completions stub. The pi CLI talks to it instead of a provider,
 * so the test can read the request and never a stored key. */
function startDemoModel(): Promise<{ port: number; bodies: DemoModelBody[]; close: () => void }> {
  const bodies: DemoModelBody[] = [];
  const server = createServer((_req, res) => {
    const chunks: Buffer[] = [];
    _req.on("data", (chunk: Buffer) => chunks.push(chunk));
    _req.on("end", () => {
      let parsed: DemoModelBody = {};
      try { parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")) as DemoModelBody; } catch { /* not json */ }
      bodies.push(parsed);
      const line = (delta: Record<string, unknown>, finish: string | null) =>
        `data: ${JSON.stringify({ id: "chatcmpl-demo", object: "chat.completion.chunk", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
      if (parsed.stream) {
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.write(line({ role: "assistant", content: "ok" }, null));
        res.write(line({}, "stop"));
        res.write("data: [DONE]\n\n");
        res.end();
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        id: "chatcmpl-demo",
        object: "chat.completion",
        choices: [{ index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" }],
      }));
    });
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      resolve({ port, bodies, close: () => server.close() });
    });
  });
}

type RpcFrame = { type?: string; command?: string; success?: boolean; error?: string; data?: { sessionFile?: unknown } };

/** One pi RPC process with a clean environment: PATH and a throwaway home. */
function openPiRpc(home: string, agentDir: string, work: string): {
  send: (command: Record<string, unknown>) => Promise<RpcFrame>;
  untilSettled: () => Promise<void>;
  kill: () => void;
} {
  const child: ChildProcess = spawn("pi", ["--mode", "rpc", "--provider", "demo", "--model", "demo-local"], {
    cwd: work,
    env: { PATH: process.env.PATH, HOME: home, PI_CODING_AGENT_DIR: agentDir, LANG: "C.UTF-8" },
    stdio: ["pipe", "pipe", "pipe"],
  });
  let buf = "";
  const pending = new Map<string, (frame: RpcFrame) => void>();
  child.stdout?.setEncoding("utf8");
  child.stdout?.on("data", (chunk: string) => {
    buf += chunk;
    const lines = buf.split("\n");
    buf = lines.pop() ?? "";
    for (const line of lines) {
      if (!line.trim()) continue;
      let frame: RpcFrame;
      try { frame = JSON.parse(line) as RpcFrame; } catch { continue; }
      const key = frame.type === "agent_settled" ? "agent_settled" : frame.type === "response" ? frame.command : undefined;
      if (!key || !pending.has(key)) continue;
      const wait = pending.get(key);
      pending.delete(key);
      wait?.(frame);
    }
  });
  const waitFor = (key: string) => new Promise<RpcFrame>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`pi timed out waiting for ${key}`)), 30_000);
    pending.set(key, (frame) => { clearTimeout(timer); resolve(frame); });
  });
  return {
    send: (command) => {
      const response = waitFor(String(command.type));
      child.stdin?.write(`${JSON.stringify(command)}\n`);
      return response;
    },
    untilSettled: async () => { await waitFor("agent_settled"); },
    kill: () => child.kill("SIGKILL"),
  };
}

describe.skipIf(!piCliOnPath())("pi model request after switch_session", () => {
  it("keeps the first request as a prefix when the next turn sends only its text", async () => {
    const home = mkdtempSync(join(tmpdir(), "demo-pi-prefix-"));
    const agentDir = join(home, "agent");
    const work = join(home, "work");
    mkdirSync(agentDir);
    mkdirSync(work);
    const demo = await startDemoModel();
    writeFileSync(join(agentDir, "models.json"), JSON.stringify({
      providers: {
        demo: {
          baseUrl: `http://127.0.0.1:${demo.port}/v1`,
          api: "openai-completions",
          apiKey: "demo",
          models: [{
            id: "demo-local",
            name: "Demo local",
            reasoning: false,
            input: ["text"],
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
            contextWindow: 32000,
            maxTokens: 256,
          }],
        },
      },
    }));
    const opening = `Standing rules.\n${"rule line.\n".repeat(20)}`;
    const first = openPiRpc(home, agentDir, work);
    const second = { kill: () => {} };
    try {
      const state = await first.send({ type: "get_state" });
      const sessionFile = state.data?.sessionFile;
      expect(typeof sessionFile).toBe("string");
      const settled = first.untilSettled();
      const accepted = await first.send({ type: "prompt", message: `${opening}\n\nfirst question` });
      expect(accepted.success).toBe(true);
      await settled;
      expect(existsSync(String(sessionFile))).toBe(true);
      first.kill();
      const follow = openPiRpc(home, agentDir, work);
      second.kill = follow.kill;
      const switched = await follow.send({ type: "switch_session", sessionPath: sessionFile });
      expect(switched.success).toBe(true);
      const settled2 = follow.untilSettled();
      const accepted2 = await follow.send({ type: "prompt", message: "second question" });
      expect(accepted2.success).toBe(true);
      await settled2;
      const messages = (body: DemoModelBody | undefined) => body?.messages ?? [];
      const textOf = (content: unknown) => typeof content === "string" ? content : JSON.stringify(content ?? "");
      const firstRequest = messages(demo.bodies[0]);
      const secondRequest = messages(demo.bodies[1]);
      expect(firstRequest.length).toBeGreaterThan(0);
      expect(secondRequest.slice(0, firstRequest.length)).toEqual(firstRequest);
      const users = secondRequest.filter((message) => message.role === "user").map((message) => textOf(message.content));
      expect(users.some((text) => text.includes("Standing rules."))).toBe(true);
      expect(users.filter((text) => text.includes("Standing rules.")).length).toBe(1);
      const latest = users.at(-1) ?? "";
      expect(latest).toContain("second question");
      expect(latest).not.toContain("Standing rules.");
    } finally {
      first.kill();
      second.kill();
      demo.close();
      rmSync(home, { recursive: true, force: true });
    }
  }, 60_000);
});

describe("pi standby (#1276)", () => {
  it("serves nothing when no standby waits, and dropping is safe", async () => {
    expect(takePiStandby("no-thread", "key", "/sessions/a.jsonl")).toBeUndefined();
    expect(() => dropPiStandby("no-thread")).not.toThrow();
    await expect(settledPiStandby("no-thread")).resolves.toBeUndefined();
  });

  it("leaves a turn without tokens as it is", () => {
    const turn = { threadId: "t", text: "Go", integrations: { agents: { command: "node", args: [], env: { KEEP: "1" } } } };
    expect(withWarmTokens(turn as never, "t")).toEqual(turn);
  });
});

describe("buildMcpServers", () => {
  it("mounts a selected custom mail server without unrelated built-ins", () => {
    const servers = buildMcpServers({ threadId: "selected", text: "Read mail", toolScope: { allow: ["mcp:mail:*"] }, integrations: {
      agents: { command: "node", args: ["agents"], env: {} },
      localComputer: { command: "node", args: ["computer"], env: {} },
      custom: { mail: { command: "node", args: ["mail"], env: { SYNTHETIC: "1" } } },
    } });
    expect(Object.keys(servers ?? {})).toEqual(["mail"]);
    expect(servers?.mail).toMatchObject({ scope: "custom" });
  });

  it("gates a custom server with its own result limit, and others with the app's", () => {
    const servers = buildMcpServers({ threadId: "budget", text: "Go", integrations: {
      custom: { big: { command: "node", args: ["big"], env: {} }, never: { command: "node", args: ["never"], env: {} }, plain: { command: "node", args: ["plain"], env: {} } },
      customResultBudgets: { big: 40_000, never: 0 },
    } });
    const envOf = (name: string) => (servers as Record<string, { env: Record<string, string> }>)[name]!.env;
    const budget = (name: string) => envOf(name).SAGAX_GATE_BUDGET;
    expect(budget("big")).toBe("40000");
    expect(budget("plain")).toBe(String(process.env.SAGAX_MCP_RESULT_BUDGET ? Number(process.env.SAGAX_MCP_RESULT_BUDGET) : 8_000));
    // 0 = never trim: mounted as it is, with no gate and no extra field
    expect(budget("never")).toBeUndefined();
    expect(JSON.stringify(servers?.never)).not.toContain("resultBudget");
  });

  it("compact prompt (#1276): Sagax tools compact, the bot's own big catalogs searched", () => {
    const compactPrompt = { agents: { core: "used" as const, pinned: ["list_bots", "ask_bot", "list_bots"] }, pinned: { ops: ["get_ticket"] } };
    const servers = buildMcpServers({ threadId: "compact", text: "Go", compactPrompt, integrations: {
      agents: { command: "node", args: ["agents"], env: { KEEP: "1" } },
      custom: { ops: { command: "node", args: ["ops"], env: {} } },
    } }) as Record<string, { env: Record<string, string> }>;
    expect(JSON.parse(servers.agents!.env.SAGAX_COMPACT_TOOLS!)).toEqual({ core: "used", pinned: ["ask_bot", "list_bots"] });
    expect(servers.agents!.env.KEEP).toBe("1");
    expect(JSON.parse(servers.ops!.env.SAGAX_GATE_SEARCH!).pinned).toEqual(["get_ticket"]);
    expect(JSON.parse(servers.ops!.env.SAGAX_GATE_SEARCH!).pinnedSuffixes).toBeUndefined();
    // #1935: the Perspicax account bridge also lists its own core whole
    const bridged = buildMcpServers({ threadId: "compact-px", text: "Go", compactPrompt, integrations: {
      custom: { perspicax: { command: process.execPath, args: [SPAWNED_PROXIES.perspicax], env: { SAGAX_PERSPICAX_TOKEN: "synthetic-account-token", SAGAX_PERSPICAX_TOKEN_FILE: "/fake/px-main-token" } } },
    } }) as Record<string, { env: Record<string, string> }>;
    const search = JSON.parse(bridged.perspicax!.env.SAGAX_GATE_SEARCH!);
    expect(search.pinned).toEqual(["api_describe", "api_list", "api_result_query", "api_search", "flow", "flow_action", "flow_run", "identity_switch", "memory_find", "memory_recall", "memory_search"]);
    expect(search.pinnedSuffixes).toEqual(["_action", "_query", "_write"]);
    // without a compact prompt nothing changes
    const plain = buildMcpServers({ threadId: "plain", text: "Go", integrations: {
      agents: { command: "node", args: ["agents"], env: {} },
      custom: { ops: { command: "node", args: ["ops"], env: {} } },
    } }) as Record<string, { env?: Record<string, string> }>;
    expect(plain.agents?.env?.SAGAX_COMPACT_TOOLS).toBeUndefined();
    expect(plain.ops?.env?.SAGAX_GATE_SEARCH).toBeUndefined();
  });

  it("rejects malformed policy and mounts nothing for native-only selection", () => {
    expect(() => buildMcpServers({ threadId: "bad", text: "Stop", toolScope: { allow: null } as never })).toThrow(/tool selection/i);
    expect(buildMcpServers({ threadId: "native", text: "Draft", toolScope: { allow: ["native:read", "native:write"] }, integrations: { agents: { command: "node", args: [], env: {} } } })).toBeNull();
  });
  it("returns null when there are no integrations", () => {
    expect(buildMcpServers({ threadId: "t", text: "hi" })).toBeNull();
  });

  it("passes agents/phone through as stdio servers", () => {
    const servers = buildMcpServers({
      threadId: "t",
      text: "hi",
      integrations: {
        agents: { command: "node", args: ["a"], env: { B: "2" } },
        phone: { command: "node", args: ["p"], env: {} },
      },
    });
    // agents is passed through as is. Since #2189 every other mount goes
    // through the gate while agents is mounted (it withholds the bare tool
    // names agents owns), so phone is a gate proxy whose upstream is the
    // original stdio server.
    expect(servers?.agents).toEqual({ command: "node", args: ["a"], env: { B: "2" } });
    const phone = servers?.phone as { args: string[]; env: Record<string, string> };
    expect(phone.args[0]).toMatch(/mcp-gate\.ts$/);
    expect(phone.env.SAGAX_GATE_NAME).toBe("phone");
    expect(JSON.parse(phone.env.SAGAX_GATE_UPSTREAM!)).toEqual({ command: "node", args: ["p"], env: {} });
    expect(JSON.parse(phone.env.SAGAX_GATE_WITHHOLD!)).toContain("list_threads");
  });


  it("passes a local computer (Cua/VPS) through as a direct stdio server", () => {
    const servers = buildMcpServers({
      threadId: "t",
      text: "hi",
      integrations: {
        localComputer: { command: "node", args: ["mcp"], env: { X: "y" } },
      },
    });
    expect(servers?.computer).toEqual({ command: "node", args: ["mcp"], env: { X: "y" } });
  });

  it("searches a URL server's catalog through the remote proxy, behind the gate when selected", () => {
    const whop = { type: "http" as const, url: "https://mcp.example.test/mcp", headers: { Authorization: "Bearer disposable-pi-token" } };
    const servers = buildMcpServers({ threadId: "t", text: "hi", integrations: { custom: { whop, notes: { command: "node", args: ["notes"], env: {} } } } });
    const mounted = servers?.whop as { command: string; args: string[]; env: Record<string, string> };
    expect(mounted).toMatchObject({ command: process.execPath, scope: "custom", directory: true });
    expect(mounted.args[0]).toContain("mcp-remote-proxy");
    expect(JSON.parse(mounted.env.SAGAX_REMOTE_MCP_DIRECTORY)).toEqual({ name: "whop" });
    expect(JSON.stringify(mounted.args)).not.toContain("disposable-pi-token");
    // a command server has no catalog to search for it
    expect(servers?.notes).not.toHaveProperty("directory");
    const toolScope = { allow: ["mcp:whop:*"], deny: ["mcp:whop:payments_create"] };
    const scoped = buildMcpServers({ threadId: "t", text: "hi", toolScope, integrations: { custom: { whop } } })?.whop as { args: string[]; env: Record<string, string> };
    expect(scoped).toMatchObject({ directory: true });
    expect(scoped.args[0]).toContain("mcp-gate");
    expect(scoped.env.SAGAX_GATE_DIRECTORY).toBe("1");
    expect(JSON.parse(JSON.parse(scoped.env.SAGAX_GATE_UPSTREAM).env.SAGAX_REMOTE_MCP_DIRECTORY)).toEqual({ name: "whop", toolScope });
  });

  it("sends Sagax's own Browser and Data through the approval path, as on Claude (engine parity)", () => {
    const servers = buildMcpServers({ threadId: "t", text: "hi", integrations: {
      browser: { command: "node", args: ["b"], env: {} },
      data: { command: "node", args: ["d"], env: {} },
      agents: { command: "node", args: ["a"], env: {} },
    } });
    expect(servers?.browser).toMatchObject({ scope: "approval" });
    expect(servers?.data).toMatchObject({ scope: "approval" });
    // the agents tools never ask, on every engine
    expect(servers?.agents).not.toHaveProperty("scope");
  });

  it("marks a host computer with scope so the extension gates its tools", () => {
    const servers = buildMcpServers({
      threadId: "t",
      text: "hi",
      integrations: {
        localComputer: { command: "node", args: ["mcp"], env: {}, scope: "local-computer" },
      },
    });
    expect(servers?.computer).toMatchObject({ scope: "local-computer" });
  });
});

describe("PiDriver config + install", () => {
  it("defaults to the `pi` binary", () => {
    expect(PiDriver.decodeConfig({})).toEqual({ cli: "pi", fullAuto: false });
    expect(PiDriver.decodeConfig(undefined)).toEqual({ cli: "pi", fullAuto: false });
    expect(PiDriver.decodeConfig(null)).toEqual({ cli: "pi", fullAuto: false });
    expect(PiDriver.decodeConfig({ cli: "  " })).toEqual({ cli: "pi", fullAuto: false });
  });

  it("rejects invalid config (throws → shadow snapshot)", () => {
    expect(() => PiDriver.decodeConfig(5)).toThrow(/object/);
    expect(() => PiDriver.decodeConfig({ cli: 5 })).toThrow(/string/);
    expect(() => PiDriver.decodeConfig({ fullAuto: "yes" })).toThrow(/boolean/);
  });

  it("publishes the npm installer on every platform and points docs at pi.dev", () => {
    expect(PiDriver.install).toMatchObject({
      command: {
        darwin: "npm install -g @earendil-works/pi-coding-agent",
        linux: "npm install -g @earendil-works/pi-coding-agent",
        win32: "npm install -g @earendil-works/pi-coding-agent",
      },
      docsUrl: "https://pi.dev",
      needsNode: true,
    });
    expect(PiDriver.metadata).toMatchObject({ displayName: "pi", access: "custom" });
  });
});

describe("PiDriver catalog (fake CLI)", () => {
  beforeEach(() => {
    ensureDirs();
    chmodSync(FAKE_CLI, 0o755);
  });

  it("probes the live catalog and flags every option custom", async () => {
    const catalog = await fetchPiModels(FAKE_CLI, { PATH: process.env.PATH ?? "", HOME: join(tmpdir(), "demo-pi-no-settings") });
    expect(catalog.options).toEqual([
      { id: "ollama-cloud/glm-5.2", label: "glm-5.2", custom: true, provider: "ollama-cloud" },
      { id: "openai/gpt-4o", label: "gpt-4o", custom: true, provider: "openai" },
    ]);
    // no ~/.pi/agent/settings.json in the throwaway home → first option wins
    expect(catalog.default).toBe("ollama-cloud/glm-5.2");
  });

  it("keeps an empty catalog when the probe reports no models", async () => {
    const catalog = await fetchPiModels(FAKE_CLI, {
      PATH: process.env.PATH ?? "",
      HOME: join(tmpdir(), "demo-pi-empty"),
      FAKE_PI_MODE: "no-models",
    });
    expect(catalog.options).toEqual([]);
  });

  it("reassembles the chunked catalog from a protocol-v2 runtime", async () => {
    const catalog = await fetchPiModels(FAKE_CLI, {
      PATH: process.env.PATH ?? "",
      HOME: join(tmpdir(), "demo-pi-omp-chunk"),
      FAKE_PI_MODE: "omp-chunk",
    });
    // This runtime replaces the catalog with the v1 overflow stub unless the
    // protocol-2 negotiation preceded the request, so a non-empty catalog
    // also pins that the negotiation was sent first.
    expect(catalog.options).toEqual([
      { id: "ollama-cloud/glm-5.2", label: "glm-5.2", custom: true, provider: "ollama-cloud" },
      { id: "openai/gpt-4o", label: "gpt-4o", custom: true, provider: "openai" },
    ]);
    expect(catalog.default).toBe("ollama-cloud/glm-5.2");
  });

  it("updates pi's catalog only on explicit refresh, then probes it again", async () => {
    const home = mkdtempSync(join(tmpdir(), "demo-pi-update-"));
    const dump = join(home, "launches.jsonl");
    const instance = await PiDriver.create({
      instanceId: "pi-refresh",
      displayName: undefined,
      environment: { HOME: home, FAKE_PI_DUMP: dump },
      enabled: true,
      config: { cli: FAKE_CLI, fullAuto: false },
    });
    try {
      const startup = readFileSync(dump, "utf8").trim().split("\n").map((line) => JSON.parse(line));
      expect(startup.some((entry) => entry.argv?.[0] === "update")).toBe(false);

      writeFileSync(dump, "");
      await instance.refreshModels?.();
      const refresh = readFileSync(dump, "utf8").trim().split("\n").map((line) => JSON.parse(line));
      expect(refresh.map((entry) => entry.argv)).toEqual([
        ["update", "--models", "--no-approve"],
        ["--mode", "rpc", "--no-session"],
      ]);
    } finally {
      await instance.dispose();
    }
  });

  it("reports update failure without preventing a cached catalog probe", async () => {
    expect(await updatePiModelCatalog(FAKE_CLI, {
      PATH: process.env.PATH ?? "",
      FAKE_PI_MODE: "update-error",
    })).toBe(false);
    const catalog = await fetchPiModels(FAKE_CLI, {
      PATH: process.env.PATH ?? "",
      HOME: join(tmpdir(), "demo-pi-update-error"),
      FAKE_PI_MODE: "update-error",
    });
    expect(catalog.options).toHaveLength(2);
  });
});

describe("PiDriver turns (fake CLI)", () => {
  let instance: ProviderInstance;
  let recorder: EventRecorder;

  const create = async (
    mode?: string,
    environment: Record<string, string> = {},
    fullAuto = false,
  ) => {
    instance = await PiDriver.create({
      instanceId: "pi-test",
      displayName: "pi Test",
      environment: { ...environment, ...(mode ? { FAKE_PI_MODE: mode } : {}) },
      enabled: true,
      config: { cli: FAKE_CLI, fullAuto },
    });
    recorder = recordEvents(instance.adapter);
  };

  beforeEach(() => {
    ensureDirs();
    chmodSync(FAKE_CLI, 0o755);
  });

  it("refuses a restricted turn when the loaded extension has not confirmed enforcement", async () => {
    const dir = mkdtempSync(join(tmpdir(), "demo-pi-missing-scope-"));
    const dump = join(dir, "rpc.jsonl");
    await create(undefined, { FAKE_PI_DUMP: dump });
    await expect(instance.adapter.sendTurn({ threadId: "missing-enforcement", text: "Must not reach a provider", toolScope: { allow: [] } })).rejects.toThrow(/tool selection.*enforcement/i);
    const rows = readFileSync(dump, "utf8").trim().split("\n").map((line) => JSON.parse(line));
    expect(rows.some((row) => row.argv?.includes("-e"))).toBe(true);
    expect(rows.find((row) => row.argv?.includes("-e"))?.mcpConfig?.toolScope).toEqual({ allow: [] });
    expect(rows.some((row) => row.prompt !== undefined)).toBe(false);
  });
  afterEach(async () => {
    recorder?.stop();
    await instance?.dispose();
  });

  // #4410 lot 1: a Claude account under pi, through ANTHROPIC_OAUTH_TOKEN
  it("hands the payer's Claude sign-in in pi's variables only: never in arguments, models.json, an inherited or a command variable", async () => {
    const dir = mkdtempSync(join(tmpdir(), "demo-pi-sign-in-"));
    const dump = join(dir, "rpc.jsonl");
    const payerHome = join(dir, "principals", "pr_test", "piAgent-key");
    const token = "sk-ant-oat01-fake-sign-in-value-000000000000000001";
    // the server's own variable never reaches a turn
    await create(undefined, { HOME: dir, FAKE_PI_DUMP: dump, ANTHROPIC_OAUTH_TOKEN: "sk-ant-oat01-server-own-value-0000000000000001" });
    const run = async (threadId: string, input: Record<string, unknown>) => {
      const { turnId } = await instance.adapter.sendTurn({ threadId, text: "hi", model: "anthropic/claude-test", ...input });
      await recorder.until((e) => e.type === "turn.completed" && e.turnId === turnId);
      const rows = readFileSync(dump, "utf8").trim().split("\n").map((line) => JSON.parse(line));
      return rows.filter((row) => Array.isArray(row.envConfigured)).at(-1) as { argv: string[]; envConfigured: string[] };
    };
    const without = await run("t-pi-no-sign-in", { commandEnvironment: { ANTHROPIC_OAUTH_TOKEN: "sk-ant-oat01-command-variable-000000000000001" } });
    expect(without.envConfigured).not.toContain("ANTHROPIC_OAUTH_TOKEN");
    const signed = await run("t-pi-sign-in", { access: { via: "subscription", identity: "subscription:pr_test:claude", engineHome: payerHome, environment: { ANTHROPIC_OAUTH_TOKEN: token } } });
    expect(signed.envConfigured).toContain("ANTHROPIC_OAUTH_TOKEN");
    expect(JSON.stringify(signed.argv)).not.toContain(token);
    // the extension that keeps it out of the bot's shell is loaded
    expect(signed.argv).toContain("-e");
    const written = [join(payerHome, "models.json"), join(payerHome, "auth.json"), join(payerHome, "settings.json")].filter((path) => existsSync(path)).map((path) => readFileSync(path, "utf8"));
    for (const text of written) expect(text).not.toContain(token);
    expect(readFileSync(dump, "utf8")).not.toContain(token);
    // its value goes through the vault's filled-value list: redacted text
    // masks it and the encodings a log would show, not only the plain text
    const b64 = Buffer.from(token, "utf8").toString("base64");
    const reversed = [...token].reverse().join("");
    for (const shown of [token, b64, reversed]) expect(redactSecretsInText(`out: ${shown} end`)).not.toContain(shown);
  });

  // Command variables (server/vault/credential-command-env.ts): pi's bash tool runs
  // in pi's own process environment, started for every turn.
  it("hands command variables to pi's environment only when the turn carries them", async () => {
    const dir = mkdtempSync(join(tmpdir(), "demo-pi-cmdvar-"));
    const dump = join(dir, "rpc.jsonl");
    await create(undefined, { FAKE_PI_DUMP: dump });
    const run = async (threadId: string, commandEnvironment?: Record<string, string>) => {
      const { turnId } = await instance.adapter.sendTurn({ threadId, text: "hi", ...(commandEnvironment ? { commandEnvironment } : {}) });
      await recorder.until((e) => e.type === "turn.completed" && e.turnId === turnId);
      const rows = readFileSync(dump, "utf8").trim().split("\n").map((line) => JSON.parse(line));
      return rows.filter((row) => Array.isArray(row.envConfigured)).at(-1) as { argv: string[]; envConfigured: string[] };
    };
    const on = await run("t-pi-cmdvar", { EXAMPLE_API_KEY: "fake-command-variable-value", OPENAI_API_KEY: "fake-provider-value" });
    expect(on.envConfigured).toContain("EXAMPLE_API_KEY");
    // never a provider key pi would bill
    expect(on.envConfigured).not.toContain("OPENAI_API_KEY");
    expect(JSON.stringify(on.argv)).not.toContain("fake-command-variable-value");
    // revoked: the next turn's process has none
    const off = await run("t-pi-cmdvar");
    expect(off.envConfigured).not.toContain("EXAMPLE_API_KEY");
  });

  it("normalizes a full turn into the canonical event sequence", async () => {
    await create();
    const { turnId } = await instance.adapter.sendTurn({
      threadId: "t-happy",
      text: "hi",
      model: "ollama-cloud/glm-5.2",
    });
    await recorder.until((e) => e.type === "turn.completed");

    const types = recorder.events.map((e) => e.type);
    expect(types).toEqual([
      "turn.started",
      "session.started",
      "content.delta",
      "content.delta",
      "content.delta",
      "item.completed", // assistant_text
      "turn.completed",
    ]);
    expect(recorder.events.every((e) => e.turnId === turnId && e.provider === "piAgent")).toBe(true);

    const session = recorder.events.find((e) => e.type === "session.started")!;
    expect((session as { sessionId: string }).sessionId).toMatch(/\/fake\/pi-session-\d+\.json/);

    const text = recorder.events.find(
      (e) => e.type === "item.completed" && (e as { itemType: string }).itemType === "assistant_text",
    )!;
    expect((text as { text: string }).text).toBe("Hello from pi");

    const done = recorder.events.at(-1)!;
    expect(done).toMatchObject({ type: "turn.completed", ok: true, stopReason: "end_turn", usage: { input: 12, output: 3 } });
    expect(instance.adapter.hasSession("t-happy")).toBe(false);
  });

  it("reassembles chunked turn frames from a protocol-v2 runtime", async () => {
    await create("omp-chunk");
    const { turnId } = await instance.adapter.sendTurn({ threadId: "t-omp-chunk", text: "hi" });
    await recorder.until((e) => e.type === "turn.completed" && e.turnId === turnId);

    const text = recorder.events.find(
      (e) => e.type === "item.completed" && (e as { itemType: string }).itemType === "assistant_text",
    )!;
    expect((text as { text: string }).text).toBe("Hello from pi");
    expect(recorder.events.at(-1)).toMatchObject({ type: "turn.completed", ok: true, stopReason: "end_turn" });
  });

  it("sends images as native base64 prompt content without copying bytes into diagnostics", async () => {
    const dir = mkdtempSync(join(tmpdir(), "demo-pi-image-"));
    const dump = join(dir, "dump.jsonl");
    const imagePath = join(dir, "tiny.png");
    const bytes = Buffer.from("private-image-bytes");
    const base64 = bytes.toString("base64");
    writeFileSync(imagePath, bytes);
    await create(undefined, { FAKE_PI_DUMP: dump });

    const { turnId } = await instance.adapter.sendTurn({
      threadId: "t-pi-native-image",
      text: "What is this?",
      images: [{ path: imagePath, mime: "image/png", bytes: bytes.length }],
    });
    await recorder.until((event) => event.type === "turn.completed" && event.turnId === turnId);

    const rows = readFileSync(dump, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { prompt?: { message?: string; images?: unknown[] } });
    expect(rows.find((row) => row.prompt)?.prompt).toEqual({
      message: "What is this?",
      images: [{ type: "image", data: base64, mimeType: "image/png" }],
    });

    const nativeLog = readFileSync(join(NATIVE_DIR, "t-pi-native-image.ndjson"), "utf8");
    expect(nativeLog).not.toContain(base64);
    expect(nativeLog).toContain(`[image data: ${base64.length} base64 chars]`);
  });

  it("resumes a prior pi session using the sessionFile resume cursor", async () => {
    await create();
    const first = await instance.adapter.sendTurn({ threadId: "t-resume", text: "first" });
    await recorder.until((e) => e.type === "turn.completed" && e.turnId === first.turnId);
    const firstSession = recorder.events.find((e) => e.type === "session.started" && e.turnId === first.turnId) as
      | { sessionId: string }
      | undefined;
    expect(firstSession?.sessionId).toMatch(/\/fake\/pi-session-\d+\.json/);

    const second = await instance.adapter.sendTurn({
      threadId: "t-resume",
      text: "second",
      resumeCursor: firstSession!.sessionId,
    });
    await recorder.until((e) => e.type === "turn.completed" && e.turnId === second.turnId);
    const secondSession = recorder.events.find((e) => e.type === "session.started" && e.turnId === second.turnId) as
      | { sessionId: string }
      | undefined;
    expect(secondSession?.sessionId).toBe(firstSession?.sessionId);
  });

  it("names a persisted session before its file exists and writes that file on the first prompt", async () => {
    const dir = mkdtempSync(join(tmpdir(), "demo-pi-named-"));
    const cwd = realpathSync(dir);
    const dump = join(dir, "dump.jsonl");
    const sessions = join(dir, "sessions");
    const neighbor = join(sessions, piSessionDirName(cwd), "other-conversation.jsonl");
    mkdirSync(join(sessions, piSessionDirName(cwd)), { recursive: true });
    const neighborBody = JSON.stringify({ type: "session", version: 3, id: "other-conversation", cwd }) + "\n";
    writeFileSync(neighbor, neighborBody);
    await create(undefined, { HOME: dir, FAKE_PI_DUMP: dump, FAKE_PI_SESSIONS: sessions });
    const threadId = "t-pi-named-" + randomUUID();
    const compactPrompt = { agents: { core: "used" as const, pinned: [] }, pinned: {} };
    const { turnId } = await instance.adapter.sendTurn({
      threadId, text: "first", cwd, compactPrompt,
      system: "Standing rules.", systemStable: "Standing rules.", systemVolatile: "",
    });
    await recorder.until((e) => e.type === "turn.completed" && e.turnId === turnId);
    const rows = readFileSync(dump, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line) as {
      getState?: { sessionFile?: string | null; fileExisted?: boolean };
      prompt?: { message?: string };
    });
    const named = rows.find((row) => row.getState)?.getState;
    expect(typeof named?.sessionFile).toBe("string");
    expect(named?.fileExisted).toBe(false);
    expect(named?.sessionFile).not.toBe(neighbor);
    const session = recorder.events.find((e) => e.type === "session.started" && e.turnId === turnId) as { sessionId: string };
    expect(session.sessionId).toBe(named?.sessionFile);
    const header = JSON.parse(readFileSync(session.sessionId, "utf8").split("\n")[0]!) as { id?: string };
    expect(session.sessionId).toContain(header.id);
    expect(readFileSync(neighbor, "utf8")).toBe(neighborBody);
  });

  it("keeps the named session so the first model request is a prefix of the second", async () => {
    const dir = mkdtempSync(join(tmpdir(), "demo-pi-prefix-"));
    const cwd = realpathSync(dir);
    const dump = join(dir, "dump.jsonl");
    await create(undefined, { HOME: dir, FAKE_PI_DUMP: dump, FAKE_PI_SESSIONS: join(dir, "sessions") });
    const threadId = "t-pi-prefix-" + randomUUID();
    const compactPrompt = { agents: { core: "used" as const, pinned: [] }, pinned: {} };
    const prompts = () =>
      readFileSync(dump, "utf8").split("\n").filter(Boolean)
        .map((line) => JSON.parse(line) as { prompt?: { message?: string }; modelMessages?: Array<{ role: string; content: string }> })
        .filter((row) => row.prompt);
    const send = async (text: string, cursor?: string) => {
      const { turnId } = await instance.adapter.sendTurn({
        threadId, text, cwd, compactPrompt,
        system: "Standing rules.", systemStable: "Standing rules.", systemVolatile: "",
        ...(cursor ? { resumeCursor: cursor } : {}),
      });
      await recorder.until((e) => e.type === "turn.completed" && e.turnId === turnId);
      const session = recorder.events.find((e) => e.type === "session.started" && e.turnId === turnId) as { sessionId: string };
      const row = prompts().at(-1)!;
      return { message: row.prompt!.message!, modelMessages: row.modelMessages ?? [], cursor: session.sessionId };
    };
    const first = await send("first");
    expect(first.message).toContain("Standing rules.");
    expect(first.cursor).toMatch(/\.jsonl$/);
    const second = await send("second", first.cursor);
    expect(second.message).toBe("second");
    expect(second.cursor).toBe(first.cursor);
    expect(second.modelMessages.slice(0, first.modelMessages.length)).toEqual(first.modelMessages);
    expect(second.modelMessages.length).toBe(first.modelMessages.length + 1);
    expect(second.modelMessages.at(-1)).toEqual({ role: "user", content: "second" });
  });

  it("does not resume another conversation when pi cannot name its session", async () => {
    const dir = mkdtempSync(join(tmpdir(), "demo-pi-unnamed-"));
    const cwd = realpathSync(dir);
    const dump = join(dir, "dump.jsonl");
    const sessions = join(dir, "sessions");
    const neighbor = join(sessions, piSessionDirName(cwd), "other-conversation.jsonl");
    mkdirSync(join(sessions, piSessionDirName(cwd)), { recursive: true });
    writeFileSync(neighbor, JSON.stringify({ type: "session", version: 3, id: "other-conversation", cwd }) + "\n");
    await create("old-rpc", { HOME: dir, FAKE_PI_DUMP: dump, FAKE_PI_SESSIONS: sessions });
    const threadId = "t-pi-unnamed-" + randomUUID();
    const compactPrompt = { agents: { core: "used" as const, pinned: [] }, pinned: {} };
    const send = async (text: string) => {
      const { turnId } = await instance.adapter.sendTurn({
        threadId, text, cwd, compactPrompt,
        system: "Standing rules.", systemStable: "Standing rules.", systemVolatile: "",
      });
      await recorder.until((e) => e.type === "turn.completed" && e.turnId === turnId);
      const session = recorder.events.find((e) => e.type === "session.started" && e.turnId === turnId) as { sessionId: string | null };
      const message = readFileSync(dump, "utf8").split("\n").filter(Boolean)
        .map((line) => JSON.parse(line) as { prompt?: { message?: string } })
        .filter((row) => row.prompt).at(-1)?.prompt?.message;
      return { message, cursor: session.sessionId };
    };
    const first = await send("first");
    expect(first.cursor).toBeNull();
    expect(first.message).toContain("Standing rules.");
    const second = await send("second");
    expect(second.cursor).toBeNull();
    expect(second.message).toContain("Standing rules.");
    expect(second.message).not.toBe("second");
  });

  it("resumes the session file pi wrote when pi cannot name its session", async () => {
    const dir = mkdtempSync(join(tmpdir(), "demo-pi-old-rpc-"));
    // pi names the session folder after its cwd, and a child sees the resolved path
    const cwd = realpathSync(dir);
    const dump = join(dir, "dump.jsonl");
    // An older pi: new_session is answered without a session file and
    // get_state is an unknown command. The session file pi writes for the
    // folder is the only trace of the session this turn opened.
    await create("old-rpc", { HOME: dir, FAKE_PI_DUMP: dump, FAKE_PI_SESSIONS: join(dir, ".pi", "agent", "sessions") });
    const threadId = "t-pi-old-rpc-" + randomUUID();
    const compactPrompt = { agents: { core: "used" as const, pinned: [] }, pinned: {} };
    const prompts = () =>
      readFileSync(dump, "utf8").split("\n").filter(Boolean)
        .map((line) => JSON.parse(line) as { prompt?: { message?: string } })
        .filter((row) => row.prompt).map((row) => row.prompt!.message!);
    const send = async (text: string, cursor?: string) => {
      const { turnId } = await instance.adapter.sendTurn({
        threadId, text, cwd, compactPrompt,
        system: "Standing rules.", systemStable: "Standing rules.", systemVolatile: "",
        ...(cursor ? { resumeCursor: cursor } : {}),
      });
      await recorder.until((e) => e.type === "turn.completed" && e.turnId === turnId);
      const session = recorder.events.find((e) => e.type === "session.started" && e.turnId === turnId) as { sessionId: string };
      return { message: prompts().at(-1)!, cursor: session.sessionId };
    };

    const first = await send("first");
    // The driver learned the session pi wrote for this folder even though
    // pi never named it.
    expect(dirname(first.cursor)).toBe(join(dir, ".pi", "agent", "sessions", piSessionDirName(cwd)));
    expect(first.cursor).toMatch(/_old-session-\d+-\d+\.jsonl$/);
    expect(existsSync(first.cursor)).toBe(true);
    // The session is resumable: the next turn adds to the conversation,
    // it does not replay the whole opening prompt.
    const second = await send("second", first.cursor);
    expect(second.message).toBe("second");
    expect(second.cursor).toBe(first.cursor);
  });

  it("delivers the full prompt once per session and rides volatile changes as notes", async () => {
    const dir = mkdtempSync(join(tmpdir(), "demo-pi-split-"));
    const dump = join(dir, "dump.jsonl");
    await create(undefined, { FAKE_PI_DUMP: dump });
    // The receipt store is keyed by thread and session file, so a unique
    // thread keeps the run hermetic against earlier suite executions.
    const threadId = "t-pi-prompt-split-" + randomUUID();
    const prompts = () =>
      readFileSync(dump, "utf8").split("\n").filter(Boolean)
        .map((line) => JSON.parse(line) as { prompt?: { message?: string } })
        .filter((row) => row.prompt).map((row) => row.prompt!.message!);
    const send = async (text: string, volatile: string, cursor?: string) => {
      const { turnId } = await instance.adapter.sendTurn({
        threadId,
        text,
        system: "Standing rules.\n\n" + volatile,
        systemStable: "Standing rules.",
        systemVolatile: volatile,
        ...(cursor ? { resumeCursor: cursor } : {}),
      });
      await recorder.until((e) => e.type === "turn.completed" && e.turnId === turnId);
      const session = recorder.events.find((e) => e.type === "session.started" && e.turnId === turnId) as { sessionId: string };
      return { message: prompts().at(-1)!, cursor: session.sessionId };
    };

    // The establishing turn carries the full prompt, exactly as before.
    const first = await send("first", "Memory: likes quiet hours.");
    expect(first.message).toBe("Standing rules.\n\nMemory: likes quiet hours.\n\nfirst");
    // The resumed session already carries it: later turns go through bare.
    const second = await send("second", "Memory: likes quiet hours.", first.cursor);
    expect(second.message).toBe("second");
    // A changed volatile half rides the next prompt as a labelled note.
    const third = await send("third", "Memory: moved to Toronto.", first.cursor);
    expect(third.message)
      .toBe("Context from Sagax updated since this conversation started; it replaces any earlier copy:\n\nMemory: moved to Toronto.\n\nthird");
  });

  // #4215: a skill or a rule edited mid-conversation re-sent the whole opening
  // block (62 to 85 KB) on pi; only the section that changed rides now.
  it("rides a changed stable section alone instead of the whole opening block (#4215)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "demo-pi-stable-split-"));
    const dump = join(dir, "dump.jsonl");
    await create(undefined, { FAKE_PI_DUMP: dump });
    const threadId = "t-pi-stable-split-" + randomUUID();
    const prompts = () =>
      readFileSync(dump, "utf8").split("\n").filter(Boolean)
        .map((line) => JSON.parse(line) as { prompt?: { message?: string } })
        .filter((row) => row.prompt).map((row) => row.prompt!.message!);
    const send = async (text: string, skills: string, cursor?: string) => {
      const stableSections = [{ id: "soul", text: "Standing rules." }, { id: "skills", text: `\n\n${skills}` }];
      const stable = stableSections.map((section) => section.text).join("");
      const { turnId } = await instance.adapter.sendTurn({
        threadId,
        text,
        system: `${stable}\n\nMemory: likes quiet hours.`,
        systemStable: stable,
        systemVolatile: "Memory: likes quiet hours.",
        systemStableSections: stableSections,
        systemVolatileSections: [{ id: "memory", text: "Memory: likes quiet hours." }],
        ...(cursor ? { resumeCursor: cursor } : {}),
      });
      await recorder.until((e) => e.type === "turn.completed" && e.turnId === turnId);
      const session = recorder.events.find((e) => e.type === "session.started" && e.turnId === turnId) as { sessionId: string };
      return { message: prompts().at(-1)!, cursor: session.sessionId };
    };

    const first = await send("first", "Skill: invoices.");
    expect(first.message).toBe("Standing rules.\n\nSkill: invoices.\n\nMemory: likes quiet hours.\n\nfirst");
    // the skills section changed: it rides alone, the rest of the block stays in the session
    const second = await send("second", "Skill: quotes.", first.cursor);
    expect(second.message).toBe(`${VOLATILE_SECTIONS_NOTE_PREFIX}\n\nSkill: quotes.\n\nsecond`);
  });

  it("re-establishes the full prompt after pi compaction summarizes the session", async () => {
    const dir = mkdtempSync(join(tmpdir(), "demo-pi-compaction-"));
    const dump = join(dir, "dump.jsonl");
    await create("compaction", { FAKE_PI_DUMP: dump });
    // The receipt store is keyed by thread and session file, so a unique
    // thread keeps the run hermetic against earlier suite executions.
    const threadId = "t-pi-compaction-" + randomUUID();
    const prompts = () =>
      readFileSync(dump, "utf8").split("\n").filter(Boolean)
        .map((line) => JSON.parse(line) as { prompt?: { message?: string } })
        .filter((row) => row.prompt).map((row) => row.prompt!.message!);
    const send = async (text: string, cursor?: string) => {
      const { turnId } = await instance.adapter.sendTurn({
        threadId,
        text,
        system: "Standing rules.\n\nMemory: likes quiet hours.",
        systemStable: "Standing rules.",
        systemVolatile: "Memory: likes quiet hours.",
        ...(cursor ? { resumeCursor: cursor } : {}),
      });
      await recorder.until((e) => e.type === "turn.completed" && e.turnId === turnId);
      const session = recorder.events.find((e) => e.type === "session.started" && e.turnId === turnId) as { sessionId: string };
      return { message: prompts().at(-1)!, cursor: session.sessionId };
    };

    // The establishing turn carries the full prompt; the fake then compacts
    // mid-turn, and the compaction events must drop the just-written receipt.
    const first = await send("first");
    expect(first.message).toBe("Standing rules.\n\nMemory: likes quiet hours.\n\nfirst");
    // Compaction summarized the delivery away: the next turn re-establishes
    // the standing prompt instead of running bare against a stale receipt.
    const second = await send("second", first.cursor);
    expect(second.message).toBe("Standing rules.\n\nMemory: likes quiet hours.\n\nsecond");
  });

  it("keeps pi alive through post-run compaction recovery and re-establishes the full prompt", async () => {
    const dir = mkdtempSync(join(tmpdir(), "demo-pi-compaction-recovery-"));
    const dump = join(dir, "dump.jsonl");
    await create("compaction-recovery", { FAKE_PI_DUMP: dump });
    const threadId = "t-pi-compaction-recovery-" + randomUUID();
    const prompts = () =>
      readFileSync(dump, "utf8").split("\n").filter(Boolean)
        .map((line) => JSON.parse(line) as { prompt?: { message?: string } })
        .filter((row) => row.prompt).map((row) => row.prompt!.message!);
    const send = async (text: string, cursor?: string) => {
      const { turnId } = await instance.adapter.sendTurn({
        threadId,
        text,
        system: "Standing rules.\n\nMemory: likes quiet hours.",
        systemStable: "Standing rules.",
        systemVolatile: "Memory: likes quiet hours.",
        ...(cursor ? { resumeCursor: cursor } : {}),
      });
      await recorder.until((e) => e.type === "turn.completed" && e.turnId === turnId);
      const session = recorder.events.find((e) => e.type === "session.started" && e.turnId === turnId) as { sessionId: string };
      return { message: prompts().at(-1)!, cursor: session.sessionId };
    };

    // The establishing turn ends, pi schedules overflow-recovery compaction
    // after a non-terminal agent_end, and only then resumes for the final
    // turn and the terminal agent_end. Settling at turn_end would kill the
    // child before the late compaction events could drop the receipt.
    const first = await send("first");
    expect(first.message).toBe("Standing rules.\n\nMemory: likes quiet hours.\n\nfirst");
    // The recovery compaction summarized the delivery away: the next turn
    // re-establishes the standing prompt instead of running bare against a
    // receipt the missed events should have invalidated.
    const second = await send("second", first.cursor);
    expect(second.message).toBe("Standing rules.\n\nMemory: likes quiet hours.\n\nsecond");
  });

  it("honors upstream willRetry agent_end frames through post-run compaction recovery", async () => {
    const dir = mkdtempSync(join(tmpdir(), "demo-pi-compaction-recovery-upstream-"));
    const dump = join(dir, "dump.jsonl");
    await create("compaction-recovery-upstream", { FAKE_PI_DUMP: dump });
    const threadId = "t-pi-compaction-recovery-upstream-" + randomUUID();
    const prompts = () =>
      readFileSync(dump, "utf8").split("\n").filter(Boolean)
        .map((line) => JSON.parse(line) as { prompt?: { message?: string } })
        .filter((row) => row.prompt).map((row) => row.prompt!.message!);
    const send = async (text: string, cursor?: string) => {
      const { turnId } = await instance.adapter.sendTurn({
        threadId,
        text,
        system: "Standing rules.\n\nMemory: likes quiet hours.",
        systemStable: "Standing rules.",
        systemVolatile: "Memory: likes quiet hours.",
        ...(cursor ? { resumeCursor: cursor } : {}),
      });
      await recorder.until((e) => e.type === "turn.completed" && e.turnId === turnId);
      const session = recorder.events.find((e) => e.type === "session.started" && e.turnId === turnId) as { sessionId: string };
      return { message: prompts().at(-1)!, cursor: session.sessionId };
    };

    // Upstream pi marks the pre-recovery agent_end with willRetry: true and
    // closes the run with agent_settled; settling on the unmarked frame the
    // way older drivers treated turn_end would kill the child before the
    // overflow-recovery compaction could invalidate the receipt.
    const first = await send("first");
    expect(first.message).toBe("Standing rules.\n\nMemory: likes quiet hours.\n\nfirst");
    const second = await send("second", first.cursor);
    expect(second.message).toBe("Standing rules.\n\nMemory: likes quiet hours.\n\nsecond");
  });

  it("re-anchors the full prompt after eight bare turns on one session", async () => {
    const dir = mkdtempSync(join(tmpdir(), "demo-pi-reanchor-"));
    const dump = join(dir, "dump.jsonl");
    await create(undefined, { FAKE_PI_DUMP: dump });
    const threadId = "t-pi-reanchor-" + randomUUID();
    const messages: string[] = [];
    let cursor: string | undefined;
    for (let i = 0; i < 10; i++) {
      const { turnId } = await instance.adapter.sendTurn({
        threadId,
        text: "turn " + i,
        system: "Standing rules.\n\nMemory: likes quiet hours.",
        systemStable: "Standing rules.",
        systemVolatile: "Memory: likes quiet hours.",
        ...(cursor ? { resumeCursor: cursor } : {}),
      });
      await recorder.until((e) => e.type === "turn.completed" && e.turnId === turnId);
      const session = recorder.events.find((e) => e.type === "session.started" && e.turnId === turnId) as { sessionId: string };
      cursor ??= session.sessionId;
      const row = readFileSync(dump, "utf8").split("\n").filter(Boolean)
        .map((line) => JSON.parse(line) as { prompt?: { message?: string } })
        .filter((r) => r.prompt).at(-1);
      messages.push(row!.prompt!.message!);
    }
    const full = "Standing rules.\n\nMemory: likes quiet hours.";
    expect(messages[0]).toBe(full + "\n\nturn 0");
    for (let i = 1; i <= 8; i++) expect(messages[i]).toBe("turn " + i);
    expect(messages[9]).toBe(full + "\n\nturn 9");
  });

  it("fails the turn and writes no receipt when pi rejects the prompt", async () => {
    const dir = mkdtempSync(join(tmpdir(), "demo-pi-prompt-reject-"));
    const dump = join(dir, "dump.jsonl");
    await create("prompt-reject", { FAKE_PI_DUMP: dump });
    const threadId = "t-pi-prompt-reject-" + randomUUID();
    const { turnId } = await instance.adapter.sendTurn({
      threadId,
      text: "first",
      system: "Standing rules.\n\nMemory: likes quiet hours.",
      systemStable: "Standing rules.",
      systemVolatile: "Memory: likes quiet hours.",
    });
    const done = await recorder.until((e) => e.type === "turn.completed" && e.turnId === turnId);
    expect(done).toMatchObject({ ok: false, stopReason: "failed" });
    expect(recorder.events.find((e) => e.type === "runtime.error")).toMatchObject({
      message: "pi prompt failed",
    });
    // A healthy pi resuming the same session: the rejected prompt left no
    // receipt, so the full prompt rides again instead of a bare turn.
    recorder.stop();
    await instance.dispose();
    await create(undefined, { FAKE_PI_DUMP: dump });
    const second = await instance.adapter.sendTurn({
      threadId,
      text: "second",
      system: "Standing rules.\n\nMemory: likes quiet hours.",
      systemStable: "Standing rules.",
      systemVolatile: "Memory: likes quiet hours.",
      resumeCursor: "/fake/pi-session-1.json",
    });
    await recorder.until((e) => e.type === "turn.completed" && e.turnId === second.turnId);
    const row = readFileSync(dump, "utf8").split("\n").filter(Boolean)
      .map((line) => JSON.parse(line) as { prompt?: { message?: string } })
      .filter((r) => r.prompt).at(-1);
    expect(row?.prompt?.message).toBe("Standing rules.\n\nMemory: likes quiet hours.\n\nsecond");
  });

  it("keeps the full prompt when no session could be established", async () => {
    const dir = mkdtempSync(join(tmpdir(), "demo-pi-split-error-"));
    const dump = join(dir, "dump.jsonl");
    await create("session-error", { FAKE_PI_DUMP: dump });
    const { turnId } = await instance.adapter.sendTurn({
      threadId: "t-pi-prompt-split-error-" + randomUUID(),
      text: "bare",
      system: "Standing rules.\n\nMemory: likes quiet hours.",
      systemStable: "Standing rules.",
      systemVolatile: "Memory: likes quiet hours.",
    });
    await recorder.until((e) => e.type === "turn.completed" && e.turnId === turnId);
    const message = readFileSync(dump, "utf8").split("\n").filter(Boolean)
      .map((line) => JSON.parse(line) as { prompt?: { message?: string } })
      .find((row) => row.prompt)?.prompt?.message;
    // Without a session the prompt is the model's only context: the turn
    // keeps the full block and writes no receipt.
    expect(message).toBe("Standing rules.\n\nMemory: likes quiet hours.\n\nbare");
  });

  it("fails promptly when the pi process exits before replying", async () => {
    await create("exit-early");
    const { turnId } = await instance.adapter.sendTurn({ threadId: "t-exit", text: "hi" });
    const done = await recorder.until((e) => e.type === "turn.completed" && e.turnId === turnId);
    expect(done).toMatchObject({ ok: false, stopReason: "failed" });
    expect(instance.adapter.hasSession("t-exit")).toBe(false);
    expect(recorder.events.find((event) => event.type === "runtime.error")).toMatchObject({
      message: expect.stringContaining("fake-pi: simulated startup failure"),
    });
  });

  // #3063: only the kit extension pi cannot load is left out; a guard, or an
  // extension Sagax cannot name, fails the turn in the chat.
  const extensionKit = () => {
    const dir = mkdtempSync(join(tmpdir(), "demo-pi-ext-kit-"));
    const kit = join(dir, "kit");
    mkdirSync(join(kit, "extensions"), { recursive: true });
    for (const name of ["voice.ts", "tone.ts", "audit-guard.ts"]) writeFileSync(join(kit, "extensions", name), "export default () => {};\n");
    return { kit, home: join(dir, "home"), dump: join(dir, "dump.jsonl") };
  };
  const turnRuns = (dump: string) => readFileSync(dump, "utf8").split("\n").filter(Boolean)
    .map((line) => JSON.parse(line) as { argv?: string[] })
    // the turn's children carry the Sagax MCP extension (a model probe does not)
    .filter((row) => row.argv?.includes("-e"))
    .map((row) => row.argv ?? []);
  const loads = (argv: string[], name: string) => argv.some((value, index) => argv[index - 1] === "-e" && basename(value) === name);

  it("leaves out only the kit extension pi cannot load, and says so in the chat", async () => {
    resetPiExtensionFailures();
    const { kit, home, dump } = extensionKit();
    await create("extension-load-error", { FAKE_PI_DUMP: dump, SAGAX_PI_KIT_DIR: kit, PI_CODING_AGENT_DIR: home, FAKE_PI_BAD_EXTENSION: "voice.ts" });
    const threadId = "t-ext-retry-" + randomUUID();
    const { turnId } = await instance.adapter.sendTurn({ threadId, text: "hi" });
    const done = await recorder.until((e) => e.type === "turn.completed" && e.turnId === turnId);
    expect(done).toMatchObject({ ok: true });
    const own = recorder.events.filter((e) => e.turnId === turnId);
    expect(own.filter((e) => e.type === "turn.started")).toHaveLength(1);
    expect(own.filter((e) => e.type === "turn.completed")).toHaveLength(1);
    expect(own.filter((e) => e.type === "runtime.error")).toEqual([]);
    expect(own.filter((e) => e.type === "runtime.notice")).toEqual([
      expect.objectContaining({ message: expect.stringContaining("voice.ts") }),
    ]);
    const runs = turnRuns(dump);
    expect(runs).toHaveLength(2);
    expect(loads(runs[0]!, "voice.ts")).toBe(true);
    expect(loads(runs[1]!, "voice.ts")).toBe(false);
    expect(loads(runs[1]!, "tone.ts")).toBe(true);
    expect(loads(runs[1]!, "audit-guard.ts")).toBe(true);
    expect(runs[1]).not.toContain("--no-extensions");
    // pi cannot find it by itself either
    expect(existsSync(join(home, "extensions", "voice.ts"))).toBe(false);

    // the process remembers: the next turn starts pi once, still in the open
    const next = await instance.adapter.sendTurn({ threadId: threadId + "-2", text: "again" });
    expect(await recorder.until((e) => e.type === "turn.completed" && e.turnId === next.turnId)).toMatchObject({ ok: true });
    expect(turnRuns(dump)).toHaveLength(3);
    expect(recorder.events.filter((e) => e.turnId === next.turnId && e.type === "runtime.notice")).toHaveLength(1);

    // a fixed extension is loaded again
    writeFileSync(join(kit, "extensions", "voice.ts"), "export default () => { /* fixed */ };\n");
    recorder.stop();
    await instance.dispose();
    await create("happy", { FAKE_PI_DUMP: dump, SAGAX_PI_KIT_DIR: kit, PI_CODING_AGENT_DIR: home });
    const fixed = await instance.adapter.sendTurn({ threadId: threadId + "-3", text: "fixed" });
    expect(await recorder.until((e) => e.type === "turn.completed" && e.turnId === fixed.turnId)).toMatchObject({ ok: true });
    expect(loads(turnRuns(dump).at(-1)!, "voice.ts")).toBe(true);
    resetPiExtensionFailures();
  });

  // #3063 (review 0.8.70, section 3): a dying pi can drop its stdin before
  // it closes. The broken write must not fail the turn ahead of the close
  // that retries it without the extension pi could not load.
  it("still retries without the extension when pi's stdin breaks before its close", async () => {
    resetPiExtensionFailures();
    const { kit, home, dump } = extensionKit();
    await create("extension-load-error", {
      FAKE_PI_DUMP: dump,
      SAGAX_PI_KIT_DIR: kit,
      PI_CODING_AGENT_DIR: home,
      FAKE_PI_BAD_EXTENSION: "voice.ts",
      FAKE_PI_STDIN_FIRST: "1",
    });
    const threadId = "t-ext-epipe-" + randomUUID();
    const started = Date.now();
    const { turnId } = await instance.adapter.sendTurn({ threadId, text: "hi" });
    const done = await recorder.until((e) => e.type === "turn.completed" && e.turnId === turnId);
    expect(done).toMatchObject({ ok: true });
    // the close decided, well before the fallback for a pi that never closes
    expect(Date.now() - started).toBeLessThan(PI_CLOSE_GRACE_MS);
    const own = recorder.events.filter((e) => e.turnId === turnId);
    expect(own.filter((e) => e.type === "turn.completed")).toHaveLength(1);
    expect(own.filter((e) => e.type === "runtime.error")).toEqual([]);
    expect(own.filter((e) => e.type === "runtime.notice")).toEqual([
      expect.objectContaining({ message: expect.stringContaining("voice.ts") }),
    ]);
    const runs = turnRuns(dump);
    expect(runs).toHaveLength(2);
    expect(loads(runs[0]!, "voice.ts")).toBe(true);
    expect(loads(runs[1]!, "voice.ts")).toBe(false);
    resetPiExtensionFailures();
  });

  it("fails the turn in the chat when a guard does not load, without running it", async () => {
    resetPiExtensionFailures();
    const { kit, home, dump } = extensionKit();
    await create("extension-load-error", { FAKE_PI_DUMP: dump, SAGAX_PI_KIT_DIR: kit, PI_CODING_AGENT_DIR: home, FAKE_PI_BAD_EXTENSION: "audit-guard.ts" });
    const { turnId } = await instance.adapter.sendTurn({ threadId: "t-ext-guard-" + randomUUID(), text: "hi" });
    const done = await recorder.until((e) => e.type === "turn.completed" && e.turnId === turnId);
    expect(done).toMatchObject({ ok: false, stopReason: "failed" });
    const own = recorder.events.filter((e) => e.turnId === turnId);
    expect(own.filter((e) => e.type === "turn.completed")).toHaveLength(1);
    expect(own.filter((e) => e.type === "runtime.error")).toEqual([
      expect.objectContaining({ message: expect.stringMatching(/guard audit-guard\.ts.*did not run/) }),
    ]);
    expect(turnRuns(dump)).toHaveLength(1);
  });

  it("fails once, with pi's words, when Sagax cannot name the extension", async () => {
    resetPiExtensionFailures();
    await create("extension-load-error-always");
    const threadId = "t-ext-retry-fail-" + randomUUID();
    const { turnId } = await instance.adapter.sendTurn({ threadId, text: "hi" });
    const done = await recorder.until((e) => e.type === "turn.completed" && e.turnId === turnId);
    expect(done).toMatchObject({ ok: false, stopReason: "failed" });
    const own = recorder.events.filter((e) => e.turnId === turnId);
    expect(own.filter((e) => e.type === "turn.completed")).toHaveLength(1);
    expect(own.filter((e) => e.type === "runtime.error")).toEqual([
      expect.objectContaining({ message: expect.stringMatching(/cannot tell which one[\s\S]*Failed to load extension/) }),
    ]);
  });

  it("drains stderr beyond pipe capacity while a cold turn runs", async () => {
    await create("stderr-flood");
    const { turnId } = await instance.adapter.sendTurn({ threadId: "t-stderr-flood", text: "hi" });
    expect(await recorder.until((event) => event.type === "turn.completed" && event.turnId === turnId)).toMatchObject({ ok: true });
    expect(recorder.events.filter((event) => event.type === "runtime.error")).toEqual([]);
  });

  it("surfaces a pi turn error instead of reporting an empty success", async () => {
    await create("turn-error");
    const { turnId } = await instance.adapter.sendTurn({ threadId: "t-turn-error", text: "hi" });
    const done = await recorder.until((e) => e.type === "turn.completed" && e.turnId === turnId);
    expect(done).toMatchObject({ ok: false, stopReason: "failed", usage: { input: 0, output: 0 } });
    expect(recorder.events.find((e) => e.type === "runtime.error")).toMatchObject({
      message: "Invalid schema for function 'computer_browser_prepare'",
    });
    expect(instance.adapter.hasSession("t-turn-error")).toBe(false);
  });

  // 2026-10-27: a local model's failure says what is wrong and what to do,
  // never a usage limit.
  it("words a local model's failure plainly, with the server's own reason", async () => {
    const home = mkdtempSync(join(tmpdir(), "demo-pi-local-error-"));
    await create("turn-error", { HOME: home, FAKE_PI_ERROR: "503 This local model is unavailable. The computer is offline, or it is not shared with you." });
    const { turnId } = await instance.adapter.sendTurn({ threadId: "t-local-error", text: "test", model: encodeInjectId("omlx", "Demo-Medium-Chat") });
    await recorder.until((e) => e.type === "turn.completed" && e.turnId === turnId);
    const error = recorder.events.find((e) => e.type === "runtime.error" && e.turnId === turnId) as { message: string };
    expect(error.message).toMatch(/^The local model is not answering: .*try again\. \(the local server said: "This local model is unavailable"\)$/);
    expect(error.message).not.toMatch(/limit/i);
  });

  it("never answers on pi's default model when it cannot switch to a local one", async () => {
    const home = mkdtempSync(join(tmpdir(), "demo-pi-local-refused-"));
    await create(undefined, { HOME: home, FAKE_PI_SET_MODEL_REFUSE: "1" });
    // the turn fails before its prompt is sent, so sendTurn itself rejects
    await instance.adapter.sendTurn({ threadId: "t-local-refused", text: "test", model: encodeInjectId("omlx", "Demo-Medium-Chat") }).catch(() => undefined);
    const done = await recorder.until((e) => e.type === "turn.completed" && e.threadId === "t-local-refused");
    expect(done).toMatchObject({ ok: false });
    const error = recorder.events.find((e) => e.type === "runtime.error" && e.threadId === "t-local-refused") as { message: string };
    expect(error.message).toMatch(/^pi could not switch to the local model Demo-Medium-Chat, so it did not answer on another model\./);
    expect(recorder.events.some((e) => e.type === "item.completed" && e.threadId === "t-local-refused")).toBe(false);
  });

  it("never answers on pi's default model when it cannot switch to a hosted one (#3079)", async () => {
    const home = mkdtempSync(join(tmpdir(), "demo-pi-hosted-refused-"));
    await create(undefined, { HOME: home, FAKE_PI_SET_MODEL_REFUSE: "1" });
    await instance.adapter.sendTurn({ threadId: "t-hosted-refused", text: "test", model: "openrouter/anthropic/claude-fable-5.1" }).catch(() => undefined);
    const done = await recorder.until((e) => e.type === "turn.completed" && e.threadId === "t-hosted-refused");
    expect(done).toMatchObject({ ok: false });
    const error = recorder.events.find((e) => e.type === "runtime.error" && e.threadId === "t-hosted-refused") as { message: string };
    expect(error.message).toMatch(/^pi could not switch to the model anthropic\/claude-fable-5\.1 on openrouter, so it did not answer on another model\./);
    expect(error.message).not.toMatch(/xai/i);
    expect(recorder.events.some((e) => e.type === "item.completed" && e.threadId === "t-hosted-refused")).toBe(false);
  });

  it("writes a local model into the payer's own pi home, the one the child reads", async () => {
    const home = mkdtempSync(join(tmpdir(), "demo-pi-payer-home-"));
    const payerHome = join(home, "principals", "pr_test", "piAgent-key");
    await create(undefined, { HOME: home });
    const { turnId } = await instance.adapter.sendTurn({
      threadId: "t-payer-home", text: "hi", model: encodeInjectId("omlx", "Demo-Medium-Chat"),
      access: { via: "speaker-key", identity: "speaker-key:pr_test:key", engineHome: payerHome, environment: {} },
    });
    await recorder.until((e) => e.type === "turn.completed" && e.turnId === turnId);
    const written = JSON.parse(readFileSync(join(payerHome, "models.json"), "utf8")) as { providers: Record<string, { models: Array<{ id: string }> }> };
    expect(written.providers.omlx!.models.some((m) => m.id === "Demo-Medium-Chat")).toBe(true);
  });

  it("opens a new session rather than resume another person's (#1276)", async () => {
    const home = mkdtempSync(join(tmpdir(), "demo-pi-session-owner-"));
    const homeA = join(home, "principals", "pr_a", "piAgent-key");
    const homeB = join(home, "principals", "pr_b", "piAgent-key");
    const sessionA = join(homeA, "sessions", "--work--", "a.jsonl");
    await create(undefined, { HOME: home });
    const access = (engineHome: string) => ({ via: "server" as const, identity: "local", engineHome });
    const theirs = await instance.adapter.sendTurn({ threadId: "t-session-b", text: "hi", resumeCursor: sessionA, access: access(homeB) });
    await recorder.until((e) => e.type === "turn.completed" && e.turnId === theirs.turnId);
    const started = recorder.events.find((e) => e.type === "session.started" && e.turnId === theirs.turnId) as { sessionId?: string | null };
    expect(started.sessionId).not.toBe(sessionA);
    const own = await instance.adapter.sendTurn({ threadId: "t-session-a", text: "hi", resumeCursor: sessionA, access: access(homeA) });
    await recorder.until((e) => e.type === "turn.completed" && e.turnId === own.turnId);
    expect(recorder.events.find((e) => e.type === "session.started" && e.turnId === own.turnId)).toMatchObject({ sessionId: sessionA });
  });

  it("keeps a hosted model's error as pi said it", async () => {
    await create("turn-error", { FAKE_PI_ERROR: "503 Service Unavailable" });
    const { turnId } = await instance.adapter.sendTurn({ threadId: "t-hosted-error", text: "hi", model: "openai/gpt-4o" });
    await recorder.until((e) => e.type === "turn.completed" && e.turnId === turnId);
    expect(recorder.events.find((e) => e.type === "runtime.error" && e.turnId === turnId)).toMatchObject({ message: "503 Service Unavailable" });
  });

  // #4410: the vendor refuses the person's Claude account under pi: the turn
  // is rejected as not started with nothing shown, so the harness lands it
  // in the Claude engine; another failure keeps pi's own words
  it("rejects a turn whose Claude account the vendor refused, with nothing shown, and keeps other failures", async () => {
    const signIn = { via: "subscription", identity: "subscription:pr_test:claude", environment: { ANTHROPIC_OAUTH_TOKEN: "sk-ant-oat01-fake-refused-value-0000000000000001" } };
    await create("turn-error", { FAKE_PI_ERROR: "OAuth authentication is currently not supported." });
    await expect(instance.adapter.sendTurn({ threadId: "t-refused", text: "hi", model: "anthropic/claude-test", startupRecovery: true, access: signIn as never }))
      .rejects.toMatchObject({ name: "PiClaudeAccountRefusedError" });
    expect(recorder.events.filter((e) => e.threadId === "t-refused" && (e.type === "runtime.error" || e.type === "turn.completed"))).toEqual([]);
    await instance?.dispose();
    await create("turn-error", { FAKE_PI_ERROR: "429 rate_limit_error" });
    const { turnId } = await instance.adapter.sendTurn({ threadId: "t-limited", text: "hi", model: "anthropic/claude-test", startupRecovery: true, access: signIn as never });
    await recorder.until((e) => e.type === "turn.completed" && e.turnId === turnId);
    expect(recorder.events.find((e) => e.type === "runtime.error" && e.turnId === turnId)).toMatchObject({ message: "429 rate_limit_error" });
  });

  it("advertises images and every harness effort level", async () => {
    await create();
    expect(instance.adapter.capabilities.images).toBe(true);
    expect(instance.adapter.capabilities.effortLevels).toEqual(["none", "low", "medium", "high", "xhigh", "max"]);
  });

  it("pins reasoning effort via set_thinking_level after the model", async () => {
    const dir = mkdtempSync(join(tmpdir(), "demo-pi-effort-"));
    const dump = join(dir, "dump.jsonl");
    await create(undefined, { FAKE_PI_DUMP: dump });
    const { turnId } = await instance.adapter.sendTurn({
      threadId: "t-effort",
      text: "hi",
      model: "ollama-cloud/glm-5.2",
      effort: "high",
    });
    await recorder.until((e) => e.type === "turn.completed" && e.turnId === turnId);
    const levels = readFileSync(dump, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { thinkingLevel?: string })
      .filter((record) => record.thinkingLevel !== undefined)
      .map((record) => record.thinkingLevel!);
    expect(levels).toEqual(["high"]);
  });

  it("maps the none effort to pi's off and sends nothing without effort", async () => {
    const dir = mkdtempSync(join(tmpdir(), "demo-pi-effort-"));
    const dump = join(dir, "dump.jsonl");
    await create(undefined, { FAKE_PI_DUMP: dump });
    const none = await instance.adapter.sendTurn({ threadId: "t-none", text: "hi", effort: "none" });
    await recorder.until((e) => e.type === "turn.completed" && e.turnId === none.turnId);
    const plain = await instance.adapter.sendTurn({ threadId: "t-plain", text: "hi" });
    await recorder.until((e) => e.type === "turn.completed" && e.turnId === plain.turnId);
    const levels = readFileSync(dump, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { thinkingLevel?: string })
      .filter((record) => record.thinkingLevel !== undefined)
      .map((record) => record.thinkingLevel!);
    // exactly one pin across both turns: the "none" turn's off — a plain turn
    // must not touch the thinking level at all
    expect(levels).toEqual(["off"]);
  });

  it("scrubs provider and workspace credentials from every pi child env", async () => {
    const dir = mkdtempSync(join(tmpdir(), "demo-pi-dump-"));
    const dump = join(dir, "dump.jsonl");
    // Plant a workspace credential on the harness process itself — the leak
    // path is `...process.env`, not just input.environment.
    const savedBoat = process.env.BOX_TOKEN;
    const savedXai = process.env.XAI_API_KEY;
    process.env.BOX_TOKEN = "boat-secret-value";
    process.env.XAI_API_KEY = "xai-secret-value";
    try {
      await create(undefined, {
        FAKE_PI_DUMP: dump,
        ANTHROPIC_API_KEY: "anthropic-secret-value",
        OPENAI_API_KEY: "openai-secret-value",
      });
      await instance.dispose();
    } finally {
      if (savedBoat === undefined) delete process.env.BOX_TOKEN;
      else process.env.BOX_TOKEN = savedBoat;
      if (savedXai === undefined) delete process.env.XAI_API_KEY;
      else process.env.XAI_API_KEY = savedXai;
    }

    const rows = readFileSync(dump, "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as { argv: string[]; envConfigured: string[] });
    expect(rows.some((row) => row.argv.join(" ") === "--mode rpc --no-session")).toBe(true);
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.envConfigured).toContain("PATH");
      expect(row.envConfigured).not.toContain("ANTHROPIC_API_KEY");
      expect(row.envConfigured).not.toContain("OPENAI_API_KEY");
      expect(row.envConfigured).not.toContain("XAI_API_KEY");
      expect(row.envConfigured).not.toContain("BOX_TOKEN");
    }
    expect(JSON.stringify(rows)).not.toContain("anthropic-secret-value");
    expect(JSON.stringify(rows)).not.toContain("openai-secret-value");
  });

  it("mounts integrations as stdio MCP servers and loads the pi-mcp-extension", async () => {
    const dir = mkdtempSync(join(tmpdir(), "demo-pi-mcp-dump-"));
    const dump = join(dir, "dump.jsonl");
    await create(undefined, { FAKE_PI_DUMP: dump });
    const { turnId } = await instance.adapter.sendTurn({
      threadId: "t-mcp",
      text: "hi",
      integrations: {
        agents: { command: "node", args: ["agents-proxy.js"], env: { SAGAX_COMMS_TOKEN: "ck" } },
      },
    });
    await recorder.until((e) => e.type === "turn.completed" && e.turnId === turnId);

    const rows = readFileSync(dump, "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as { argv: string[]; mcpConfig?: { mcpServers?: Record<string, any> } | null });
    const mcpRow = rows.find((r) => r.mcpConfig != null);
    expect(mcpRow).toBeTruthy();

    // the extension rides `-e` so the external pi process mounts the servers
    const extIndex = mcpRow!.argv.indexOf("-e");
    expect(extIndex).toBeGreaterThanOrEqual(0);
    expect(mcpRow!.argv[extIndex + 1]).toContain("pi-mcp-extension");
    expect(mcpRow!.argv).not.toContain("--no-builtin-tools");

    const servers = mcpRow!.mcpConfig!.mcpServers!;
    // a built-in server passes through verbatim as a stdio server
    expect(servers.agents).toMatchObject({ command: "node", args: ["agents-proxy.js"], env: { SAGAX_COMMS_TOKEN: "ck" } });
  });

  it("withholds pi builtins on an organization turn and still loads the Sagax MCP extension", async () => {
    const dir = mkdtempSync(join(tmpdir(), "demo-pi-withhold-"));
    const dump = join(dir, "dump.jsonl");
    await create(undefined, { FAKE_PI_DUMP: dump });
    expect(instance.adapter.capabilities.withholdsHostTools).toBe(true);
    const { turnId } = await instance.adapter.sendTurn({
      threadId: "t-withhold",
      text: "hi",
      withholdHostTools: true,
      integrations: { agents: { command: "node", args: ["agents-proxy.js"], env: {} } },
    });
    await recorder.until((e) => e.type === "turn.completed" && e.turnId === turnId);
    const rows = readFileSync(dump, "utf8").trim().split("\n").map((line) => JSON.parse(line) as { argv: string[] });
    const argv = rows.find((row) => row.argv.includes("-e"))!.argv;
    expect(argv).toContain("--no-builtin-tools");
    expect(argv).toContain("--no-extensions");
    const excluded = argv[argv.indexOf("--exclude-tools") + 1];
    for (const name of ["read", "bash", "powershell", "edit", "write", "grep", "find", "ls"]) expect(excluded.split(",")).toContain(name);
    const ext = argv.indexOf("-e");
    expect(ext).toBeGreaterThan(argv.indexOf("--no-extensions"));
    expect(argv[ext + 1]).toContain("pi-mcp-extension");
  });

  it("rides the toolUse auto-continue and only settles on the final end_turn", async () => {
    await create("tooluse");
    await instance.adapter.sendTurn({ threadId: "t-tool", text: "run it" });
    const done = await recorder.until((e) => e.type === "turn.completed");

    // a tool ran and completed, then pi auto-continued to synthesize the reply
    expect(recorder.events.filter((e) => e.type === "item.started").length).toBe(1);
    expect(recorder.events.filter((e) => e.type === "item.completed" && (e as { itemType: string }).itemType === "tool").length).toBe(1);
    expect(recorder.events.find((event) => event.type === "item.started")).toMatchObject({ summary: "echo hi", input: expect.stringContaining("echo hi") });
    expect(recorder.events.find((event) => event.type === "item.completed" && event.itemType === "tool")).toMatchObject({ output: expect.stringContaining('"text": "hi"') });
    expect(JSON.stringify(recorder.events)).not.toContain("pi-input-secret");
    expect(JSON.stringify(recorder.events)).not.toContain("pi-output-secret");
    expect(done).toMatchObject({ ok: true, stopReason: "end_turn" });
    expect((done as { usage: { input: number; output: number } }).usage).toEqual({ input: 12, output: 2 });
    const text = recorder.events.find(
      (e) => e.type === "item.completed" && (e as { itemType: string }).itemType === "assistant_text",
    ) as { text: string } | undefined;
    expect(text?.text).toBe("done");
    expect(instance.adapter.hasSession("t-tool")).toBe(false);
  });

  it("names the server and tool a pi-mcp-adapter `mcp` call ran, not the gateway", async () => {
    await create("mcpgateway");
    await instance.adapter.sendTurn({ threadId: "t-gateway", text: "look it up" });
    await recorder.until((e) => e.type === "turn.completed");
    const started = recorder.events.filter((event) => event.type === "item.started") as Array<{ title: string; input?: string }>;
    expect(started.map((event) => event.title)).toEqual([
      "mcp__pulsatrix-psa__cw_psa_query",
      "mcp__pulsatrix-psa__api_search",
      "mcp",
    ]);
    // the arguments are the tool's own, so the step reads "tickets", not the gateway's envelope
    expect(JSON.parse(started[0]!.input!)).toEqual({ resource: "service.tickets", id: "296221" });
    expect(JSON.parse(started[1]!.input!)).toEqual({ query: "schedule today" });
    const completed = recorder.events.filter((event) => event.type === "item.completed" && (event as { itemType: string }).itemType === "tool");
    expect(completed.map((event) => (event as { ok: boolean }).ok)).toEqual([true, false, true]);
  });

  it("emits each assistant text block before the tool that follows it", async () => {
    await create("interleave");
    await instance.adapter.sendTurn({ threadId: "t-interleave", text: "go", model: "ollama-cloud/glm-5.2" });
    await recorder.until((e) => e.type === "turn.completed");

    const types = recorder.events.map((e) => e.type);
    expect(types).toEqual([
      "turn.started",
      "session.started",
      "content.delta",
      "item.completed", // before one
      "item.started",
      "item.completed", // tool
      "content.delta",
      "item.completed", // before two
      "item.started",
      "item.completed", // tool
      "content.delta",
      "item.completed", // after
      "turn.completed",
    ]);
    const texts = recorder.events
      .filter((e) => e.type === "item.completed" && (e as { itemType: string }).itemType === "assistant_text")
      .map((e) => (e as { text: string }).text);
    expect(texts).toEqual(["before one", "before two", "after"]);
  });

  it("brokers a permission ask through request.opened → respondToRequest", async () => {
    await create("permission");
    await instance.adapter.sendTurn({ threadId: "t-perm", text: "go" });
    await recorder.until((e) => e.type === "request.opened");
    expect(recorder.events.some((e) => e.type === "request.opened")).toBe(true);

    const outcome = await instance.adapter.respondToRequest("t-perm", "ask-1", { behavior: "allow" });
    expect(outcome).toBe("allowed-once");

    const done = await recorder.until((e) => e.type === "turn.completed");
    expect(done).toMatchObject({ ok: true, stopReason: "end_turn" });
    expect(recorder.events.some((e) => e.type === "request.resolved")).toBe(true);
  });

  it("per-bot Ask restores host approval on a legacy full-auto instance", async () => {
    await create("permission", {}, true);
    expect(instance.adapter.capabilities.localComputerMcp).toBe(true);
    const localComputer = {
      command: "/cua-driver",
      args: ["mcp"],
      env: {},
      platform: "linux" as const,
      scope: "local-computer" as const,
    };

    await expect(instance.adapter.sendTurn({
      threadId: "t-pi-legacy-full-auto",
      text: "go",
      integrations: { localComputer },
    })).rejects.toThrow(/interactive approval broker/);

    await instance.adapter.sendTurn({
      threadId: "t-pi-ask-override",
      text: "go",
      approvalMode: "ask",
      integrations: { localComputer },
    });
    const opened = await recorder.until((e) => e.type === "request.opened");
    await instance.adapter.respondToRequest(
      "t-pi-ask-override",
      (opened as { requestId: string }).requestId,
      { behavior: "allow" },
    );
    await recorder.until((e) => e.type === "turn.completed");
  });

  it("registers an ask before emitting it so synchronous auto-approval works", async () => {
    await create("permission");
    let unsubscribe = () => {};
    const outcome = new Promise<string>((resolve) => {
      unsubscribe = instance.adapter.onEvent((event) => {
        if (event.type !== "request.opened" || !event.requestId) return;
        // This mirrors the harness's auto-approve listener: emit() invokes it
        // synchronously, so the ask must already be in pending here.
        void instance.adapter
          .respondToRequest(event.threadId, event.requestId, { behavior: "allow" })
          .then(resolve);
      });
    });
    await instance.adapter.sendTurn({ threadId: "t-sync-auto", text: "go" });
    expect(await outcome).toBe("allowed-once");
    unsubscribe();
    const done = await recorder.until((event) => event.type === "turn.completed");
    expect(done).toMatchObject({ ok: true, stopReason: "end_turn" });
  });

  it("renders a select ask as a question with choices and returns the picked value", async () => {
    const dir = mkdtempSync(join(tmpdir(), "demo-pi-question-"));
    const dump = join(dir, "dump.jsonl");
    await create("question-select", { FAKE_PI_DUMP: dump });
    await instance.adapter.sendTurn({ threadId: "t-pi-select", text: "go" });
    const opened = await recorder.until((e) => e.type === "request.opened");
    expect(opened).toMatchObject({
      requestType: "question",
      summary: "Which color?",
      choices: ["Blue", "Green"],
      questions: [{ question: "Which color?", options: [{ label: "Blue" }, { label: "Green" }] }],
    });
    // Exactly what the tabbed QuestionCard submits: one Q:/A: block, not a
    // bare option label.
    const outcome = await instance.adapter.respondToRequest("t-pi-select", (opened as { requestId: string }).requestId, {
      behavior: "answer",
      message: "The user answered your questions.\n\nQ: Which color?\nA: Green",
    });
    expect(outcome).toBe("answered");
    await recorder.until((e) => e.type === "turn.completed");
    const rows = readFileSync(dump, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { uiResponse?: { id?: string; value?: string; cancelled?: boolean } });
    expect(rows.find((row) => row.uiResponse)?.uiResponse).toMatchObject({ id: "ask-select", value: "Green" });
  });

  it("returns typed text verbatim for a free-text input ask", async () => {
    const dir = mkdtempSync(join(tmpdir(), "demo-pi-input-"));
    const dump = join(dir, "dump.jsonl");
    await create("question-input", { FAKE_PI_DUMP: dump });
    await instance.adapter.sendTurn({ threadId: "t-pi-input", text: "go" });
    const opened = await recorder.until((e) => e.type === "request.opened");
    expect(opened).toMatchObject({ requestType: "question", summary: "Which city?" });
    expect(opened).not.toHaveProperty("choices");
    await instance.adapter.respondToRequest("t-pi-input", (opened as { requestId: string }).requestId, {
      behavior: "answer",
      message: "  Toronto  ",
    });
    await recorder.until((e) => e.type === "turn.completed");
    const rows = readFileSync(dump, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { uiResponse?: { id?: string; value?: string } });
    expect(rows.find((row) => row.uiResponse)?.uiResponse).toMatchObject({ id: "ask-input", value: "  Toronto  " });
  });

  it.each([false, true])("returns original capped options, refusing ambiguous display labels (%s)", async collision => {
    const dir = mkdtempSync(join(tmpdir(), "demo-pi-capped-question-"));
    const dump = join(dir, "dump.jsonl");
    const label = "  Green ".repeat(30);
    await create("question-select", { FAKE_PI_DUMP: dump,
      FAKE_PI_QUESTION_OPTIONS: JSON.stringify([label, collision ? label + "other" : "Blue"]) });
    await instance.adapter.sendTurn({ threadId: "t-pi-capped", text: "go" });
    const opened = await recorder.until(e => e.type === "request.opened");
    await instance.adapter.respondToRequest("t-pi-capped", (opened as { requestId: string }).requestId, {
      behavior: "answer", message: `The user answered your questions.\n\nQ: Which color?\nA: ${label.trim().slice(0, 120)}`,
    });
    await recorder.until(e => e.type === "turn.completed");
    const rows = readFileSync(dump, "utf8").split("\n").filter(Boolean).map(line => JSON.parse(line));
    expect(rows.find(row => row.uiResponse)?.uiResponse).toMatchObject(collision
      ? { id: "ask-select", cancelled: true } : { id: "ask-select", value: label });
  });

  it("denies an ask by cancelling the protocol request", async () => {
    const dir = mkdtempSync(join(tmpdir(), "demo-pi-deny-"));
    const dump = join(dir, "dump.jsonl");
    await create("question-select", { FAKE_PI_DUMP: dump });
    await instance.adapter.sendTurn({ threadId: "t-pi-deny", text: "go" });
    const opened = await recorder.until((e) => e.type === "request.opened");
    const outcome = await instance.adapter.respondToRequest("t-pi-deny", (opened as { requestId: string }).requestId, {
      behavior: "deny",
    });
    expect(outcome).toBe("rejected");
    const resolved = await recorder.until((e) => e.type === "request.resolved");
    expect(resolved).toMatchObject({ behavior: "deny", source: "user" });
    await recorder.until((e) => e.type === "turn.completed");
    const rows = readFileSync(dump, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { uiResponse?: { id?: string; cancelled?: boolean } });
    expect(rows.find((row) => row.uiResponse)?.uiResponse).toMatchObject({ id: "ask-select", cancelled: true });
  });

  it("records a refusal by an approval rule as the rule, not the person", async () => {
    // The test above is a person's decline (source user). The document form card says
    // "Refused by an approval rule." only when this event's source is auto.
    const dir = mkdtempSync(join(tmpdir(), "demo-pi-rule-deny-"));
    const dump = join(dir, "dump.jsonl");
    await create("question-select", { FAKE_PI_DUMP: dump });
    await instance.adapter.sendTurn({ threadId: "t-pi-rule", text: "go" });
    const opened = await recorder.until((e) => e.type === "request.opened");
    const outcome = await instance.adapter.respondToRequest("t-pi-rule", (opened as { requestId: string }).requestId, {
      behavior: "deny",
      message: "Refused by the person's rule.",
      source: "auto",
    });
    expect(outcome).toBe("rejected");
    const resolved = await recorder.until((e) => e.type === "request.resolved");
    expect(resolved).toMatchObject({ behavior: "deny", source: "auto" });
  });

  it("cancels an unanswered ask after 15 minutes", async () => {
    const dir = mkdtempSync(join(tmpdir(), "demo-pi-timeout-"));
    const dump = join(dir, "dump.jsonl");
    await create("question-select", { FAKE_PI_DUMP: dump });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      await instance.adapter.sendTurn({ threadId: "t-pi-timeout", text: "go" });
      const opened = await recorder.until((e) => e.type === "request.opened");
      await vi.advanceTimersByTimeAsync(15 * 60_000);
      const resolved = await recorder.until((e) => e.type === "request.resolved" && e.requestId === opened.requestId);
      expect(resolved).toMatchObject({ behavior: "deny", source: "timeout" });
      await recorder.until((e) => e.type === "turn.completed");
      const rows = readFileSync(dump, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as { uiResponse?: { id?: string; cancelled?: boolean } });
      expect(rows.find((row) => row.uiResponse)?.uiResponse).toMatchObject({ id: "ask-select", cancelled: true });
    } finally {
      vi.useRealTimers();
    }
  });

  it("cancels an ask's fail-safe timer when the turn is interrupted", async () => {
    await create("question-select");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const scheduled = vi.spyOn(globalThis, "setTimeout");
    const cancelled = vi.spyOn(globalThis, "clearTimeout");
    try {
      await instance.adapter.sendTurn({ threadId: "t-ask-interrupt", text: "go" });
      await recorder.until((e) => e.type === "request.opened");
      const askIndex = scheduled.mock.calls.findIndex(([, delay]) => delay === 15 * 60_000);
      expect(askIndex).toBeGreaterThanOrEqual(0);
      const askTimer = scheduled.mock.results[askIndex].value;
      expect(cancelled).not.toHaveBeenCalledWith(askTimer);
      await instance.adapter.interruptTurn("t-ask-interrupt");
      await recorder.until((e) => e.type === "turn.completed");
      // Assert this ask's timer was cancelled, not that the whole process
      // has no timers: killCliTree may still be polling for the real child
      // to exit, which advancing a fake clock cannot guarantee.
      expect(cancelled).toHaveBeenCalledWith(askTimer);
    } finally {
      scheduled.mockRestore();
      cancelled.mockRestore();
      vi.useRealTimers();
    }
  });

  it("respondToRequest is unavailable for an ask that is not pending", async () => {
    await create();
    await expect(instance.adapter.respondToRequest("t-none", "nope", { behavior: "allow" })).resolves.toBe("unavailable");
  });

  it("interruptTurn cancels a running turn", async () => {
    await create("permission");
    await instance.adapter.sendTurn({ threadId: "t-interrupt", text: "go" });
    await recorder.until((e) => e.type === "request.opened");
    await instance.adapter.interruptTurn("t-interrupt");
    const done = await recorder.until((e) => e.type === "turn.completed");
    expect(done).toMatchObject({ ok: true, stopReason: "cancelled" });
  });

  it("writes models.json and set_model for a host::model inject pick", async () => {
    const home = mkdtempSync(join(tmpdir(), "demo-pi-turn-inject-"));
    const dump = join(home, "dump.jsonl");
    await create(undefined, { HOME: home, FAKE_PI_DUMP: dump });
    const { turnId } = await instance.adapter.sendTurn({
      threadId: "t-inject",
      text: "hi",
      model: encodeInjectId("omlx", "Demo-Compact-Chat"),
    });
    await recorder.until((e) => e.type === "turn.completed" && e.turnId === turnId);
    const dumps = readFileSync(dump, "utf8")
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { setModel?: { provider: string; modelId: string } });
    expect(dumps.some((row) => row.setModel?.provider === "omlx" && row.setModel?.modelId === "Demo-Compact-Chat")).toBe(
      true,
    );
    const written = JSON.parse(readFileSync(join(home, ".pi", "agent", "models.json"), "utf8")) as {
      providers: { omlx: { baseUrl: string; models: Array<{ id: string }> } };
    };
    expect(written.providers.omlx.baseUrl).toBe("http://127.0.0.1:8080/v1");
    expect(written.providers.omlx.models.some((m) => m.id === "Demo-Compact-Chat")).toBe(true);
  });
});

describe("splitPiModel", () => {
  it("splits native provider/model composites, including slashes in the model id", () => {
    expect(splitPiModel("ollama-cloud/glm-5.2")).toEqual({ provider: "ollama-cloud", modelId: "glm-5.2" });
    expect(splitPiModel("openai/gpt-4o")).toEqual({ provider: "openai", modelId: "gpt-4o" });
    expect(splitPiModel("openrouter/example/demo-code")).toEqual({
      provider: "openrouter",
      modelId: "example/demo-code",
    });
  });

  it("splits live-host inject ids on ::, not /", () => {
    expect(splitPiModel("omlx::Demo-Compact-Chat")).toEqual({ provider: "omlx", modelId: "Demo-Compact-Chat" });
    expect(splitPiModel("ollama::demo-chat:large")).toEqual({ provider: "ollama", modelId: "demo-chat:large" });
    expect(splitPiModel("unsloth::unsloth/gemma-4-26B-A4B-it-GGUF")).toEqual({
      provider: "unsloth",
      modelId: "unsloth/gemma-4-26B-A4B-it-GGUF",
    });
  });

  it("returns null for empty or unstructured ids", () => {
    expect(splitPiModel("")).toBeNull();
    expect(splitPiModel("glm-5.2")).toBeNull();
  });
});

describe("preferPiInjectRows", () => {
  it("drops host/model rows when the same live host::model is present", () => {
    const catalog = preferPiInjectRows({
      default: "omlx/Demo-Compact-Chat",
      options: [
        { id: "omlx/Demo-Compact-Chat", label: "Demo-Compact-Chat", custom: true },
        { id: "openai/gpt-4o", label: "GPT-4o", custom: true },
        { id: "omlx::Demo-Compact-Chat", label: "Demo-Compact-Chat (oMLX)", custom: true, loaded: true },
      ],
    });
    expect(catalog.options.map((o) => o.id)).toEqual(["openai/gpt-4o", "omlx::Demo-Compact-Chat"]);
    expect(catalog.default).toBe("omlx::Demo-Compact-Chat");
  });

  it("leaves the catalog alone when there are no inject rows", () => {
    const catalog = {
      default: "omlx/keep",
      options: [{ id: "omlx/keep", label: "keep", custom: true as const }],
    };
    expect(preferPiInjectRows(catalog)).toEqual(catalog);
  });
});

describe("ensurePiInjectModel", () => {
  it("upserts a provider into ~/.pi/agent/models.json without dropping existing models", () => {
    const home = mkdtempSync(join(tmpdir(), "demo-pi-inject-"));
    mkdirSync(join(home, ".pi", "agent"), { recursive: true });
    writeFileSync(
      join(home, ".pi", "agent", "models.json"),
      JSON.stringify({
        providers: {
          omlx: {
            baseUrl: "http://127.0.0.1:8080/v1",
            api: "openai-completions",
            apiKey: "omlx",
            compat: { supportsDeveloperRole: false, supportsReasoningEffort: true },
            models: [{ id: "keep-me", name: "Keep me", contextWindow: 8192, maxTokens: 1024 }],
          },
        },
      }),
    );
    const split = ensurePiInjectModel("omlx::Demo-Compact-Chat", { HOME: home });
    expect(split).toEqual({ provider: "omlx", modelId: "Demo-Compact-Chat" });
    const written = JSON.parse(readFileSync(join(home, ".pi", "agent", "models.json"), "utf8")) as {
      providers: {
        omlx: {
          baseUrl: string;
          api: string;
          apiKey: string;
          models: Array<{ id: string; contextWindow?: number }>;
        };
      };
    };
    expect(written.providers.omlx.baseUrl).toBe("http://127.0.0.1:8080/v1");
    expect(written.providers.omlx.api).toBe("openai-completions");
    expect(written.providers.omlx.apiKey).toBe("omlx");
    expect(written.providers.omlx.models.map((m) => m.id)).toEqual(["keep-me", "Demo-Compact-Chat"]);
    expect(written.providers.omlx.models[0]).toMatchObject({ id: "keep-me", contextWindow: 8192 });
  });

  it("writes Unsloth's studio token, not the placeholder", () => {
    const home = mkdtempSync(join(tmpdir(), "demo-pi-unsloth-"));
    const split = ensurePiInjectModel("unsloth::Demo-Medium-Chat", {
      HOME: home,
      UNSLOTH_STUDIO_AUTH_TOKEN: "unsloth-secret",
    });
    expect(split).toEqual({ provider: "unsloth", modelId: "Demo-Medium-Chat" });
    const written = JSON.parse(readFileSync(join(home, ".pi", "agent", "models.json"), "utf8")) as {
      providers: { unsloth: { apiKey: string; baseUrl: string } };
    };
    expect(written.providers.unsloth.apiKey).toBe("unsloth-secret");
    expect(written.providers.unsloth.baseUrl).toBe(localHost("unsloth")!.baseUrl);
  });

  it("leaves official slugs and the models.json file untouched", () => {
    const home = mkdtempSync(join(tmpdir(), "demo-pi-cloud-"));
    expect(ensurePiInjectModel("openai/gpt-4o", { HOME: home })).toEqual({ provider: "openai", modelId: "gpt-4o" });
    expect(() => readFileSync(join(home, ".pi", "agent", "models.json"))).toThrow();
  });

  it("does not destroy a malformed models.json", () => {
    const home = mkdtempSync(join(tmpdir(), "demo-pi-badjson-"));
    mkdirSync(join(home, ".pi", "agent"), { recursive: true });
    const path = join(home, ".pi", "agent", "models.json");
    writeFileSync(path, "not json");
    expect(ensurePiInjectModel("omlx::Demo-Compact-Chat", { HOME: home })).toEqual({
      provider: "omlx",
      modelId: "Demo-Compact-Chat",
    });
    expect(readFileSync(path, "utf8")).toBe("not json");
  });
});

describe("applyPiLocalCatalog", () => {
  it("merges live inject rows onto the probed catalog", async () => {
    const catalog = await applyPiLocalCatalog(
      {
        default: "openai/gpt-4o",
        options: [
          { id: "openai/gpt-4o", label: "GPT-4o", custom: true },
          { id: "omlx/Demo-Compact-Chat", label: "Demo-Compact-Chat", custom: true },
        ],
      },
      { VITEST: "true", SAGAX_PROBE_LOCAL_INJECT: "1" },
      async (url) => {
        if (String(url).includes(":8080")) {
          return new Response(JSON.stringify({ data: [{ id: "Demo-Compact-Chat" }] }), { status: 200 });
        }
        return new Response("nope", { status: 500 });
      },
    );
    expect(catalog.options.some((o) => o.id === "omlx::Demo-Compact-Chat")).toBe(true);
    expect(catalog.options.some((o) => o.id === "omlx/Demo-Compact-Chat")).toBe(false);
    expect(catalog.options.some((o) => o.id === "openai/gpt-4o")).toBe(true);
  });
});

describe("PiDriver mid-turn steer (fake CLI)", () => {
  let instance: ProviderInstance;
  let recorder: EventRecorder;

  const create = async (environment: Record<string, string> = {}) => {
    instance = await PiDriver.create({
      instanceId: "pi-steer-test",
      displayName: "pi Steer Test",
      environment,
      enabled: true,
      config: { cli: FAKE_CLI, fullAuto: false },
    });
    recorder = recordEvents(instance.adapter);
  };

  beforeEach(() => {
    ensureDirs();
    chmodSync(FAKE_CLI, 0o755);
  });
  afterEach(async () => {
    recorder?.stop();
    await instance?.dispose();
  });

  it("declares queueing so the harness offers the mid-turn seam", async () => {
    await create();
    expect(instance.adapter.capabilities.queueing).toBe(true);
  });

  it("refuses steer on a thread with no running turn", async () => {
    await create();
    await expect(instance.adapter.steer!("t-idle", "peer context")).resolves.toBe("refused");
  });

  it("steers a running turn through the native steer frame and refuses once settled", async () => {
    const dir = mkdtempSync(join(tmpdir(), "demo-pi-steer-"));
    const dump = join(dir, "dump.jsonl");
    await create({ FAKE_PI_DUMP: dump, FAKE_PI_MODE: "permission" });
    await instance.adapter.sendTurn({ threadId: "t-steer", text: "go" });
    await recorder.until((e) => e.type === "request.opened");
    const envelope = "[aside from @Peer — peer context, not steering]\nheads up\n[end aside]";
    await expect(instance.adapter.steer!("t-steer", envelope)).resolves.toBe("steered");
    const rows = readFileSync(dump, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { steer?: { id?: string; message?: string } });
    const frame = rows.find((row) => row.steer)?.steer;
    expect(frame?.message).toBe(envelope);
    expect(typeof frame?.id).toBe("string");
    // Finish the held turn: the seam belongs to the RUNNING turn only.
    await instance.adapter.respondToRequest("t-steer", "ask-1", { behavior: "allow" });
    await recorder.until((e) => e.type === "turn.completed");
    await expect(instance.adapter.steer!("t-steer", "late")).resolves.toBe("refused");
  });

  it("says the running turn took a steer in once pi accepts it, and never for a refusal", async () => {
    // 2026-11-01 (repeated replies): pi queues accepted steering into the
    // running agent loop, which reads it before the turn ends. Without
    // steer.received the next turn was offered the words again.
    await create({ FAKE_PI_MODE: "permission" });
    await instance.adapter.sendTurn({ threadId: "t-steer-recv", text: "go" });
    const opened = await recorder.until((e) => e.type === "request.opened");
    await expect(instance.adapter.steer!("t-steer-recv", "and also this", { steerId: "steer-pi-0001" })).resolves.toBe("steered");
    expect(recorder.events.find((e) => e.type === "steer.received")).toMatchObject({ steerId: "steer-pi-0001", threadId: "t-steer-recv", turnId: opened.turnId });
    await instance.adapter.respondToRequest("t-steer-recv", "ask-1", { behavior: "allow" });
    await recorder.until((e) => e.type === "turn.completed");
  });

  it("never claims a refused pi steer was taken in", async () => {
    await create({ FAKE_PI_MODE: "permission", FAKE_PI_STEER_REFUSE: "1" });
    await instance.adapter.sendTurn({ threadId: "t-refuse-recv", text: "go" });
    await recorder.until((e) => e.type === "request.opened");
    await expect(instance.adapter.steer!("t-refuse-recv", "peer context", { steerId: "steer-pi-0002" })).resolves.toBe("refused");
    expect(recorder.events.some((e) => e.type === "steer.received")).toBe(false);
    await instance.adapter.respondToRequest("t-refuse-recv", "ask-1", { behavior: "allow" });
    await recorder.until((e) => e.type === "turn.completed");
  });

  it("maps an explicit runtime refusal to refused so the words stay queued", async () => {
    await create({ FAKE_PI_MODE: "permission", FAKE_PI_STEER_REFUSE: "1" });
    await instance.adapter.sendTurn({ threadId: "t-refuse", text: "go" });
    await recorder.until((e) => e.type === "request.opened");
    await expect(instance.adapter.steer!("t-refuse", "peer context")).resolves.toBe("refused");
    await instance.adapter.respondToRequest("t-refuse", "ask-1", { behavior: "allow" });
    await recorder.until((e) => e.type === "turn.completed");
  });

  // A steer written before pi accepted the turn's own prompt starts a run of its own, and pi then
  // rejects that prompt as already processing: the turn is lost. Refused, the words stay queued for the next turn.
  it("refuses a steer that arrives before the turn's own prompt is accepted", async () => {
    const dir = mkdtempSync(join(tmpdir(), "demo-pi-steer-"));
    const dump = join(dir, "dump.jsonl");
    await create({ FAKE_PI_DUMP: dump, FAKE_PI_SESSION_DELAY_MS: "800" });
    const sent = instance.adapter.sendTurn({ threadId: "t-early", text: "queued wake" });
    await recorder.until((e) => e.type === "turn.started");
    await expect(instance.adapter.steer!("t-early", "addition to assignment", { steerId: "steer-pi-0003" })).resolves.toBe("refused");
    await sent;
    await recorder.until((e) => e.type === "turn.completed");
    const rows = readFileSync(dump, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { steer?: unknown; prompt?: unknown });
    expect(rows.some((row) => row.steer)).toBe(false);
    expect(rows.some((row) => row.prompt)).toBe(true);
    expect(recorder.events.some((e) => e.type === "steer.received")).toBe(false);
  });

  it("correlates concurrent steers by frame id so a refusal lands only on its own caller", async () => {
    const dir = mkdtempSync(join(tmpdir(), "demo-pi-steer-"));
    const dump = join(dir, "dump.jsonl");
    await create({ FAKE_PI_DUMP: dump, FAKE_PI_MODE: "permission", FAKE_PI_STEER_OUT_OF_ORDER: "1" });
    await instance.adapter.sendTurn({ threadId: "t-race", text: "go" });
    await recorder.until((e) => e.type === "request.opened");
    // The fake holds the first steer's refusal until the second frame exists,
    // then answers refusal-for-first / success-for-second: keyed by command
    // name alone, the refusal would reject the second caller (requeueing
    // words pi accepted) and the first caller would hang to its timeout.
    const first = instance.adapter.steer!("t-race", "first aside");
    const second = instance.adapter.steer!("t-race", "second aside");
    await expect(first).resolves.toBe("refused");
    await expect(second).resolves.toBe("steered");
    const frames = readFileSync(dump, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { steer?: { id?: string } })
      .flatMap((row) => (row.steer ? [row.steer] : []));
    expect(frames).toHaveLength(2);
    expect(new Set(frames.map((frame) => frame.id)).size).toBe(2);
    await instance.adapter.respondToRequest("t-race", "ask-1", { behavior: "allow" });
    await recorder.until((e) => e.type === "turn.completed");
  });
});

describe("PiDriver snapshot", () => {
  beforeEach(() => chmodSync(FAKE_CLI, 0o755));

  it("reports available with the CLI version against the fake", async () => {
    const instance = await PiDriver.create({
      instanceId: "pi-snap",
      displayName: undefined,
      environment: {},
      enabled: true,
      config: { cli: FAKE_CLI, fullAuto: false },
    });
    const snap = await instance.snapshot();
    expect(snap.state).toBe("available");
    expect(snap.version).toBe("pi 0.84.2 (fake)");
    expect(snap.authenticated).toBe(true);
    await instance.dispose();
  });

  it("reports unavailable with a reason when the CLI is missing", async () => {
    const instance = await PiDriver.create({
      instanceId: "pi-missing",
      displayName: undefined,
      environment: {},
      enabled: true,
      config: { cli: "pi-definitely-not-on-path-xyz", fullAuto: false },
    });
    const snap = await instance.snapshot();
    expect(snap.state).toBe("unavailable");
    expect(snap.reason).toMatch(/not found/);
    expect(snap.reasonCode?.code).toBe("cli-not-found");
    await instance.dispose();
  });
});

describe("markSharedPrompt (#1276)", () => {
  const halves = { stable: "STABLE", volatile: "REACH|RECENT|CWD" };
  const sections = [{ id: "reach", text: "REACH|" }, { id: "recent", text: "RECENT|" }, { id: "files-cwd", text: "CWD" }];
  it("marks the end of what new conversations share, before the per-conversation sections", () => {
    expect(markSharedPrompt("STABLEREACH|RECENT|CWD\n\nquestion", halves, sections)).toBe(`STABLEREACH|${STABLE_END_MARKER}RECENT|CWD\n\nquestion`);
  });
  it("marks after the whole volatile half when no section is per conversation", () => {
    expect(markSharedPrompt("STABLEREACH|\n\nq", { stable: "STABLE", volatile: "REACH|" }, [{ id: "reach", text: "REACH|" }])).toBe(`STABLEREACH|${STABLE_END_MARKER}\n\nq`);
  });
  it("leaves a turn without the prompt, or without a split, unchanged", () => {
    expect(markSharedPrompt("just the question", halves, sections)).toBe("just the question");
    expect(markSharedPrompt("x", { stable: null, volatile: "" }, undefined)).toBe("x");
  });
});

describe("a pi started ahead for the next new conversation (#1276)", () => {
  const folder = process.platform === "win32" ? "D:/demo/work/b" : "/demo/work/b";
  const sessionFolder = process.platform === "win32" ? "--D--demo-work-b--" : "--demo-work-b--";
  it("names the session folder as pi does", () => {
    expect(piSessionDirName(folder)).toBe(sessionFolder);
  });
  it("writes a header-only session in the conversation's folder, which pi then opens", () => {
    const root = mkdtempSync(join(tmpdir(), "demo-pi-sessions-"));
    try {
      const file = writePiSession(root, folder);
      expect(file.startsWith(join(root, sessionFolder))).toBe(true);
      const header = JSON.parse(readFileSync(file, "utf8"));
      expect(header).toMatchObject({ type: "session", version: 3, cwd: folder });
      expect(file).toContain(header.id);
      expect(writePiSession(root, folder)).not.toBe(file);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("a warm before a new conversation's first message (#1276)", () => {
  let warmed: ProviderInstance | undefined;
  afterEach(async () => {
    await warmed?.dispose();
    warmed = undefined;
  });

  it.skipIf(process.platform !== "darwin")("keeps the turn contract across prepared conversations", async () => {
    ensureDirs();
    const cwd = mkdtempSync(join(tmpdir(), "demo-contract-"));
    try {
      warmed = await PiDriver.create({
        instanceId: "demo", displayName: "demo", enabled: true, config: { cli: FAKE_CLI, fullAuto: false },
        environment: { PI_CODING_AGENT_DIR: cwd, FAKE_SETTINGS_PROBE: cwd, FAKE_PI_SESSIONS: join(cwd, "sessions") },
      });
      const recorder = recordEvents(warmed.adapter);
      const turn = {
        botId: "demo", cwd, compactPrompt: { agents: { core: "used" as const, pinned: [] }, pinned: {} },
        system: "STABLE", systemStable: "STABLE", text: "",
        integrations: { custom: { ops: { command: "node", args: ["ops"], env: {} } } },
      };
      await warmed.adapter.sendTurn({ ...turn, threadId: "first", warmOnly: true });
      const { turnId } = await warmed.adapter.sendTurn({ ...turn, threadId: "second", text: "hi", asksEach: true });
      await recorder.until(event => event.type === "turn.completed" && event.turnId === turnId);
      await warmed.adapter.sendTurn({ ...turn, botId: "other", threadId: "third", warmOnly: true, guestConfined: true });
      expect(readFileSync(join(cwd, "results"), "utf8").trim().split("\n")).toEqual(["written", "EPERM", "EPERM"]);
    } finally {
      await warmed?.dispose();
      warmed = undefined;
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it("sends the shared prompt ahead, unseen, then hands its pi to the conversation", async () => {
    ensureDirs();
    chmodSync(FAKE_CLI, 0o755);
    const dir = mkdtempSync(join(tmpdir(), "demo-pi-warm-"));
    const cwd = mkdtempSync(join(tmpdir(), "demo-pi-warm-cwd-"));
    const dump = join(dir, "rpc.jsonl");
    const sessions = join(dir, "sessions");
    try {
      warmed = await PiDriver.create({
        instanceId: "pi-warm", displayName: "pi", enabled: true, config: { cli: FAKE_CLI, fullAuto: false },
        environment: { FAKE_PI_DUMP: dump, FAKE_PI_SESSIONS: sessions },
      });
      const recorder = recordEvents(warmed.adapter);
      const turn = {
        botId: "b-warm", cwd, compactPrompt: { agents: { core: "used" as const, pinned: [] }, pinned: {} },
        system: "STABLEREACH|CWD", systemStable: "STABLE", systemVolatile: "REACH|CWD",
        systemVolatileSections: [{ id: "reach", text: "REACH|" }, { id: "files-cwd", text: "CWD" }],
        integrations: { custom: { ops: { command: "node", args: ["ops"], env: {} } } },
      };
      const rows = () => readFileSync(dump, "utf8").trim().split("\n").map((line) => JSON.parse(line));
      await warmed.adapter.sendTurn({ ...turn, threadId: "t-warm", text: "", warmOnly: true });
      // no turn is shown for a warm
      expect(recorder.events).toEqual([]);
      const warm = rows().find((row) => row.prompt);
      expect(warm.warmOnly).toBe(true);
      expect(warm.prompt.message).toContain(`STABLEREACH|${STABLE_END_MARKER}`);
      // its throwaway session and its credentials leave the disk
      expect(() => readFileSync(warm.session)).toThrow();
      const { turnId } = await warmed.adapter.sendTurn({ ...turn, threadId: "t-real", text: "hi" });
      await recorder.until((event) => event.type === "turn.completed" && event.turnId === turnId);
      const real = rows().filter((row) => row.prompt).at(-1);
      expect(real.warmOnly).toBe(false);
      expect(real.prompt.message).toContain("hi");
      // the warm's pi, moved to a new session in this conversation's folder
      expect(String(real.session).startsWith(join(sessions, piSessionDirName(cwd)))).toBe(true);
    } finally {
      await warmed?.dispose();
      warmed = undefined;
      rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
      rmSync(cwd, { recursive: true, force: true, maxRetries: 5 });
    }
  });

  it("does nothing for a turn on another model, or in a conversation under way", async () => {
    ensureDirs();
    chmodSync(FAKE_CLI, 0o755);
    const dir = mkdtempSync(join(tmpdir(), "demo-pi-warm-off-"));
    const dump = join(dir, "rpc.jsonl");
    try {
      warmed = await PiDriver.create({ instanceId: "pi-warm-off", displayName: "pi", enabled: true, config: { cli: FAKE_CLI, fullAuto: false }, environment: { FAKE_PI_DUMP: dump } });
      expect(warmed.adapter.capabilities.warmSession).toBe(true);
      await warmed.adapter.sendTurn({ threadId: "t-off", text: "", warmOnly: true, cwd: dir });
      // nor for a conversation already under way: its standby pi stays its own
      await warmed.adapter.sendTurn({ threadId: "t-on", text: "", warmOnly: true, cwd: dir, resumeCursor: join(dir, "s.jsonl"),
        compactPrompt: { agents: { core: "used", pinned: [] }, pinned: {} }, integrations: { custom: { ops: { command: "node", args: ["ops"], env: {} } } } });
      const rows = (() => { try { return readFileSync(dump, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line)); } catch { return []; } })();
      expect(rows.some((row) => row.prompt)).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

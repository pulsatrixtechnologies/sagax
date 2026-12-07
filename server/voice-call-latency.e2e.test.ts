// A call's engine stays warm (docs/voice-mode-xai.md, "Latency"), end to
// end through the real server and the fake Claude CLI: accepting the call
// starts the one process every turn of the call reuses, so the first
// spoken turn pays no cold start; the per-turn comms token reaches that
// process through its token file, so its tools keep working; a hangup
// before any turn closes the idle process; a written turn outside a call
// starts a process for the same conversation; and the server logs each call turn's
// stages under the utterance id. The same holds on Grok (the ACP driver),
// whose call is warmed with no prompt and whose call turns are bare
// session/prompt requests.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, it } from "vitest";

import { launchVerificationServer, verificationServerEnvironment } from "../scripts/control-omb.ts";
import { removeTempDir, waitForExit } from "./testing/cleanup.ts";
import { freePortBlock } from "./testing/ports.ts";

const CALL_ID = "call-0123456789";

async function fixture(engineEnv: Record<string, string> = {}) {
  const server = await launchVerificationServer();
  const { url, dataDir, logPath } = server.info;
  const api = async (method: string, path: string, body?: unknown, status = 200) => {
    const response = await fetch(`${url}${path}`, {
      method, headers: { "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(10_000),
    });
    const result = await response.json() as any;
    expect(response.status, `${method} ${path}: ${JSON.stringify(result)}`).toBe(status);
    return result;
  };
  const launches = join(dataDir, "launches.jsonl");
  const wrapper = join(dataDir, "call-claude.mjs");
  writeFileSync(wrapper, [
    "#!/usr/bin/env node",
    'import { appendFileSync } from "node:fs";',
    // one line per turn process (not the version and sign-in probes)
    `if (process.argv.includes("--input-format")) appendFileSync(${JSON.stringify(launches)}, JSON.stringify({ pid: process.pid, argv: process.argv.slice(2) }) + "\\n");`,
    // each turn lists the bot's teammates through the agents proxy
    `process.env.FAKE_CLAUDE_MCP_CALLS = ${JSON.stringify(JSON.stringify([{ server: "agents", tool: "list_bots", arguments: {} }]))};`,
    // "$DATA" in a value is this fixture's data folder
    ...Object.entries(engineEnv).map(([key, value]) => `process.env[${JSON.stringify(key)}] = ${JSON.stringify(value.replaceAll("$DATA", dataDir))};`),
    'process.stdin.on("end", () => process.exit(0));',
    `await import(${JSON.stringify(pathToFileURL(fileURLToPath(new URL("./testing/fake-claude-cli.ts", import.meta.url))).href)});`,
  ].join("\n"), { mode: 0o700 });
  await api("PATCH", "/api/instances/claude", { cli: wrapper });
  const bot = (await api("POST", "/api/bots", { name: "Quasar" }, 201)).bot;
  const thread = bot.threadId as string;
  const messages = async () => (await api("GET", `/api/threads/${thread}/messages?limit=200`)).messages as any[];
  const replies = async () => (await messages()).filter((m) => m.role === "bot" && m.turnTerminal);
  const send = (body: Record<string, unknown>) => api("POST", `/api/bots/${bot.id}/messages`, { threadId: thread, ...body }, 202);
  const launched = () => (existsSync(launches) ? readFileSync(launches, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line) as { pid: number; argv: string[] }) : []);
  const pids = () => launched().map((launch) => launch.pid);
  const processes = () => pids().length;
  const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  const log = () => readFileSync(logPath, "utf8");
  /** The models the engine process was moved to while it ran (FAKE_CLAUDE_MODEL_LOG). */
  const movedTo = () => {
    const file = join(dataDir, "models.log");
    return existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter(Boolean) : [];
  };
  return { server, api, bot, thread, messages, replies, send, processes, pids, launched, alive, log, movedTo };
}

/** A call of a bot on Auto. Accepting it starts the engine on the
 * conversation's model; the first spoken line, a short one, takes Auto's
 * fast model, which is the call's model from then on. */
async function autoCall(t: Awaited<ReturnType<typeof fixture>>) {
  const mine = (await t.api("GET", "/api/bots")).bots.find((entry: any) => entry.id === t.bot.id);
  await t.api("PATCH", `/api/bots/${t.bot.id}`, { modelSelection: { ...mine.modelSelection, auto: true } });
  await t.api("POST", `/api/bots/${t.bot.id}/voice/call`, { threadId: t.thread, callId: CALL_ID, state: "start" });
  await expect.poll(() => t.processes(), { timeout: 15_000 }).toBe(1);
  const say = (index: number, text: string) =>
    t.send({ text, sendId: `send-${index}-0000000000`, voiceCall: { callId: CALL_ID, utteranceId: `utt-000000${index}` } });
  await say(0, "what time is it");
  await expect.poll(async () => (await t.replies()).length, { timeout: 20_000 }).toBe(1);
  return { say };
}

it("keeps one engine process for a whole call, its tools working on every turn", async () => {
  const t = await fixture();
  try {
    await t.api("POST", `/api/bots/${t.bot.id}/voice/call`, { threadId: t.thread, callId: CALL_ID, state: "start" });
    for (let turn = 1; turn <= 3; turn++) {
      await t.send({ text: `question ${turn}`, sendId: `send-${turn}-000000000${turn}`, voiceCall: { callId: CALL_ID, utteranceId: `utt-000000${turn}` } });
      await expect.poll(async () => (await t.replies()).length, { timeout: 15_000 }).toBe(turn);
    }
    // one cold start for the call; the later turns found the process warm
    expect(t.processes()).toBe(1);
    // the second and third turns' tools ran with their own (current) token
    const texts = (await t.replies()).map((m) => String(m.text));
    expect(texts).toHaveLength(3);
    for (const text of texts) expect(text).toContain("mcp:list_bots:ok");
    // the server's stages of each call turn, under its utterance id
    await expect.poll(() => (t.log().match(/\[voice-latency\] utt=utt-0000003 .*\(warm\)/) ? true : false), { timeout: 5_000 }).toBe(true);
    expect(t.log()).toMatch(/\[voice-latency\] utt=utt-0000001 .*\(warm\)/);
    expect(t.log()).not.toMatch(/relaunch: spawn contract changed/);

    // hung up: a written turn is not a call turn, and gets its own process
    await t.api("POST", `/api/bots/${t.bot.id}/voice/call`, { threadId: t.thread, callId: CALL_ID, state: "end" });
    await t.send({ text: "in writing now" });
    await expect.poll(async () => (await t.replies()).length, { timeout: 15_000 }).toBe(4);
    expect(t.processes()).toBe(2);
    // Nobody chose an effort for this bot: its call reasons at low, the
    // written turn at the engine's own default.
    const effort = (argv: string[]) => (argv.includes("--effort") ? argv[argv.indexOf("--effort") + 1] : undefined);
    expect(effort(t.launched()[0]!.argv)).toBe("low");
    expect(effort(t.launched()[1]!.argv)).toBeUndefined();
  } finally {
    await t.server.close();
  }
}, 120_000);

// M-20261207-025: a call's first spoken turn waited 102 s. The call's warm
// waited for an `init` the real CLI prints only once it has a prompt (this
// fake, like the real one, prints none without a prompt), and the turn
// waited for the warm with no cap of its own (D-20261206-112: a call turn
// starts at once).
it("starts a line said 10 s into a call at once, on the process the call warmed", async () => {
  const t = await fixture();
  try {
    await t.api("POST", `/api/bots/${t.bot.id}/voice/call`, { threadId: t.thread, callId: CALL_ID, state: "start" });
    await expect.poll(() => t.processes(), { timeout: 15_000 }).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 10_000));
    // bounded: before the repair this send was still open when its 10 s
    // request timeout fired, and would have been until the warm's 120 s cap
    await t.send({ text: "hello", sendId: "send-1-0000000001", voiceCall: { callId: CALL_ID, utteranceId: "utt-0000001" } });
    await expect.poll(async () => (await t.replies()).length, { timeout: 8_000 }).toBe(1);
    await expect.poll(() => /\[voice-latency\] utt=utt-0000001 /.test(t.log()), { timeout: 5_000 }).toBe(true);
    const [, dispatchMs, rest] = t.log().match(/\[voice-latency\] utt=utt-0000001 received->dispatch (\d+)ms(.*)/)!;
    expect(Number(dispatchMs)).toBeLessThan(2_000);
    // the warm was up long before: no wait for it, and the turn took its process
    expect(rest).not.toContain("warm-up");
    expect(rest).toContain("(warm)");
    expect(t.log()).toMatch(/\[turn-latency\] claude thread=\S+ path=reused /);
    expect(t.processes()).toBe(1);
  } finally {
    await t.server.close();
  }
}, 120_000);

it("starts the first line at the cap while the call's engine is still starting, on that same process", async () => {
  // an engine that answers nothing for 6 s after its launch
  const t = await fixture({ FAKE_CLAUDE_MODE: "voice", FAKE_CLAUDE_COLD_MS: "6000" });
  try {
    await t.api("POST", `/api/bots/${t.bot.id}/voice/call`, { threadId: t.thread, callId: CALL_ID, state: "start" });
    await expect.poll(() => t.processes(), { timeout: 15_000 }).toBe(1);
    await t.send({ text: "hello", sendId: "send-1-0000000001", voiceCall: { callId: CALL_ID, utteranceId: "utt-0000001" } });
    await expect.poll(async () => (await t.replies()).length, { timeout: 20_000 }).toBe(1);
    await expect.poll(() => /\[voice-latency\] utt=utt-0000001 /.test(t.log()), { timeout: 5_000 }).toBe(true);
    const [, dispatchMs, rest] = t.log().match(/\[voice-latency\] utt=utt-0000001 received->dispatch (\d+)ms(.*)/)!;
    expect(Number(dispatchMs)).toBeLessThan(2_000);
    expect(rest).toMatch(/^ \(warm-up 1\d{3}ms, cap\) /);
    expect(rest).toContain("(warm)");
    // one process: the turn took the one the call started, none was left behind
    expect(t.processes()).toBe(1);
    await t.api("POST", `/api/bots/${t.bot.id}/voice/call`, { threadId: t.thread, callId: CALL_ID, state: "end" });
    await expect.poll(() => t.alive(t.pids()[0]!), { timeout: 10_000 }).toBe(false);
  } finally {
    await t.server.close();
  }
}, 120_000);

it("Auto: a line that takes another model keeps the call's one engine process", async () => {
  const t = await fixture({ FAKE_CLAUDE_MODEL_LOG: "$DATA/models.log" });
  try {
    await autoCall(t);
    // the process the call started answered the line, moved to the line's model
    expect(t.processes()).toBe(1);
    expect(t.movedTo()).toHaveLength(1);
    expect(t.launched()[0]!.argv).not.toContain(t.movedTo()[0]);
    expect(t.log()).not.toMatch(/relaunch: spawn contract changed/);
    expect(t.log()).toMatch(/\[voice-latency\] utt=utt-0000000 .*\(warm\)/);
  } finally {
    await t.server.close();
  }
}, 120_000);

it("Auto: a call keeps the model of its first line; code runs beside it, a long request for writing stays in it", async () => {
  // a CLI recent enough to keep its session when a result lands from outside it
  const t = await fixture({ FAKE_CLAUDE_MODEL_LOG: "$DATA/models.log", FAKE_CLAUDE_VERSION: "2.1.300" });
  try {
    const call = await autoCall(t);
    // code: it starts beside the call, and its card tells the call to say the bot is on it
    const asked = (await call.say(1, "write a python function that parses the server log and refactor the tests")).message;
    expect(asked.parallelTask?.role).toBe("request");
    expect((await t.messages()).find((m) => m.parallelTask?.role === "card" && m.parallelTask.requestMessageId === asked.id)?.parallelTask.besideCall).toBe(true);
    await expect.poll(async () => (await t.messages()).some((m) => m.parallelTask?.role === "result" && m.parallelTask.requestMessageId === asked.id), { timeout: 20_000 }).toBe(true);
    await call.say(2, "thanks");
    await expect.poll(async () => (await t.replies()).length, { timeout: 20_000 }).toBe(2);
    // a long sentence that asks for writing (over 280 characters): Auto would give it a
    // stronger model in the chat; on the call it stays in the conversation, answered there
    const long = "write a letter to my neighbour about the fence between our two yards, tell him that the wind took down three panels last week, that I would like us to share the cost of the new ones, that I can be there on Saturday morning or on Sunday afternoon, and that I will bring coffee for everyone who helps";
    expect(long.length).toBeGreaterThan(280);
    const written = (await call.say(3, long)).message;
    expect(written.parallelTask).toBeUndefined();
    await expect.poll(async () => (await t.replies()).length, { timeout: 20_000 }).toBe(3);
    expect((await t.messages()).filter((m) => m.parallelTask?.role === "card")).toHaveLength(1);
    // the call's process took the first line's model once and kept it
    const callModel = t.movedTo()[0]!;
    expect(t.movedTo()).toEqual([callModel]);
    expect(t.log()).not.toMatch(/relaunch: spawn contract changed \(args\.\d+, model\)/);
    expect(t.log()).toMatch(/\[voice-latency\] utt=utt-0000002 .*\(warm\)/);
    // the task ran in its own process, on another model than the call's
    const model = (argv: string[]) => argv[argv.indexOf("--model") + 1];
    const beside = t.launched().slice(1).map((launch) => model(launch.argv));
    expect(beside.length).toBeGreaterThan(0);
    for (const taskModel of beside) expect(taskModel).not.toBe(callModel);
  } finally {
    await t.server.close();
  }
}, 120_000);

it("Auto: an engine that does not take a change of model starts again for it, and every line is answered", async () => {
  const t = await fixture({ FAKE_CLAUDE_REFUSE_SET_MODEL: "1" });
  try {
    await autoCall(t);
    expect(t.processes()).toBeGreaterThan(1);
    expect(t.log()).toMatch(/relaunch: spawn contract changed \(args\.\d+, model\)/);
    expect((await t.replies()).length).toBe(1);
  } finally {
    await t.server.close();
  }
}, 120_000);

it("starts the engine when the call is accepted, and a hangup before any turn closes it", async () => {
  const t = await fixture();
  try {
    const before = await t.messages();
    const call = (callId: string, state: "start" | "alive" | "end") =>
      t.api("POST", `/api/bots/${t.bot.id}/voice/call`, { threadId: t.thread, callId, state });
    await call(CALL_ID, "start");
    await expect.poll(() => t.processes(), { timeout: 15_000 }).toBe(1);
    const first = t.pids()[0]!;
    expect(t.alive(first)).toBe(true);
    // no transcript row, and a keepalive or a repeated start does not launch again
    expect(await t.messages()).toEqual(before);
    await call(CALL_ID, "alive");
    await call(CALL_ID, "start");
    expect(t.processes()).toBe(1);
    expect(t.alive(first)).toBe(true);
    await call(CALL_ID, "end");
    await expect.poll(() => t.alive(first), { timeout: 10_000 }).toBe(false);
    expect(await t.messages()).toEqual(before);

    await call(CALL_ID, "start");
    await expect.poll(() => t.processes(), { timeout: 15_000 }).toBe(2);
    const second = t.pids()[1]!;
    expect(t.alive(second)).toBe(true);
    // A new call on this thread reuses the idle process. The call id changes;
    // the engine does not. Give a mistaken second spawn time to appear.
    const replaced = "call-abcdef9876";
    await call(replaced, "start");
    await expect.poll(() => t.log().split("[voice-call] warming thread").length - 1, { timeout: 15_000 }).toBeGreaterThanOrEqual(3);
    const seenWarm = Date.now();
    await expect.poll(() => (Date.now() - seenWarm < 2_000 ? 0 : t.processes()), { timeout: 15_000 }).toBe(2);
    expect(t.alive(second)).toBe(true);
    expect(await t.messages()).toEqual(before);
    // The replaced call id no longer owns the thread, so its hangup is a no-op.
    await call(CALL_ID, "end");
    expect(t.alive(second)).toBe(true);
    await call(replaced, "end");
    await expect.poll(() => t.alive(second), { timeout: 10_000 }).toBe(false);
    expect(await t.messages()).toEqual(before);
  } finally {
    await t.server.close();
  }
}, 120_000);

/** The same call on Grok (the ACP driver and the fake ACP CLI in voice
 * mode): a server whose only engine is Grok, each launch's argv recorded,
 * each ACP request logged, and the agents tool called on every prompt. */
async function grokFixture() {
  const dataDir = mkdtempSync(join(tmpdir(), "omb-voice-grok-"));
  mkdirSync(join(dataDir, "tmp"), { recursive: true });
  const launches = join(dataDir, "launches.jsonl");
  const rpcLog = join(dataDir, "rpc.jsonl");
  const wrapper = join(dataDir, "call-grok.mjs");
  writeFileSync(wrapper, [
    "#!/usr/bin/env node",
    'import { appendFileSync } from "node:fs";',
    // one line per agent process (not the version, sign-in and model probes)
    `if (process.argv.includes("stdio")) appendFileSync(${JSON.stringify(launches)}, JSON.stringify({ pid: process.pid, argv: process.argv.slice(2) }) + "\\n");`,
    `await import(${JSON.stringify(pathToFileURL(fileURLToPath(new URL("./testing/fake-acp-cli.ts", import.meta.url))).href)});`,
  ].join("\n"), { mode: 0o700 });
  writeFileSync(join(dataDir, "config.json"), JSON.stringify({ instances: { grok: {
    driver: "grokAgent", displayName: "Grok fixture",
    environment: { FAKE_ACP_MODE: "voice", FAKE_ACP_VOICE_TOOL: "list_bots", FAKE_ACP_RPC_APPEND_FILE: rpcLog },
    config: { cli: wrapper, fullAuto: false },
  } } }));
  const port = await freePortBlock([0, 1]);
  let output = "";
  const child = spawn(process.execPath, ["--experimental-strip-types", fileURLToPath(new URL("./index.ts", import.meta.url))], {
    cwd: fileURLToPath(new URL("..", import.meta.url)),
    env: verificationServerEnvironment(process.env, dataDir, port),
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout!.on("data", (chunk) => (output += chunk));
  child.stderr!.on("data", (chunk) => (output += chunk));
  const url = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 60_000;
  for (;;) {
    try { if ((await fetch(`${url}/api/health`)).ok) break; } catch { /* starting */ }
    if (Date.now() > deadline || child.exitCode !== null) throw new Error(`server did not start:\n${output}`);
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  const api = async (method: string, path: string, body?: unknown, status = 200) => {
    const response = await fetch(`${url}${path}`, {
      method, headers: { "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(10_000),
    });
    const result = await response.json() as any;
    expect(response.status, `${method} ${path}: ${JSON.stringify(result)}`).toBe(status);
    return result;
  };
  // The seed bot only gets a signed-in engine by itself (#2614) and this
  // fake Grok is signed out: put the bot on it.
  const seed = (await api("GET", "/api/bots")).bots[0];
  // An effort the person chose stays on a call: spoken and written turns
  // both run at it.
  await api("PATCH", `/api/bots/${seed.id}`, { modelSelection: { instanceId: "grok", model: "grok-4.7", effort: "high" } });
  const bot = (await api("GET", "/api/bots")).bots[0];
  expect(bot.modelSelection.instanceId).toBe("grok");
  const thread = bot.threadId as string;
  const replies = async () => ((await api("GET", `/api/threads/${thread}/messages?limit=200`)).messages as any[])
    .filter((m) => m.role === "bot" && m.turnTerminal);
  const send = (body: Record<string, unknown>) => api("POST", `/api/bots/${bot.id}/messages`, { threadId: thread, ...body }, 202);
  const lines = (file: string) => (existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line)) : []);
  const processes = () => lines(launches) as Array<{ pid: number; argv: string[] }>;
  const rpc = () => (lines(rpcLog) as Array<{ method: string }>).map((entry) => entry.method).filter((method) => !method.endsWith(".result"));
  const close = async () => {
    await waitForExit(child, { signal: "SIGTERM" });
    await removeTempDir(dataDir);
  };
  return { api, bot, thread, replies, send, processes, rpc, log: () => output, close };
}

it("Grok: warms at call start, then every call turn is a bare prompt whose tools use the current token", async () => {
  const t = await grokFixture();
  try {
    // (Grok's per-turn session/set_model pin and its _x.ai/mcp/list check
    // that the MCP servers are ready before a prompt (#691) are wire calls on
    // the live session, not an establishment: they are left out. The warm's
    // cache-prime prompt sends them too, like every prompt.)
    const establishing = (methods: string[]) => methods.filter((method) => method !== "session/set_model" && method !== "_x.ai/mcp/list");
    await t.api("POST", `/api/bots/${t.bot.id}/voice/call`, { threadId: t.thread, callId: CALL_ID, state: "start" });
    // the warm: handshake, a native session, then one background cache-prime
    // prompt (not a turn). The spoken prompts come after.
    await expect.poll(() => establishing(t.rpc()), { timeout: 15_000 }).toEqual(["initialize", "authenticate", "session/new", "session/prompt"]);
    for (let turn = 1; turn <= 3; turn++) {
      await t.send({ text: `question ${turn}`, sendId: `send-${turn}-000000000${turn}`, voiceCall: { callId: CALL_ID, utteranceId: `utt-000000${turn}` } });
      await expect.poll(async () => (await t.replies()).length, { timeout: 15_000 }).toBe(turn);
    }
    // one process, one session, and nothing but prompts after the warm
    expect(t.processes()).toHaveLength(1);
    expect(establishing(t.rpc())).toEqual([
      "initialize", "authenticate", "session/new", "session/prompt",
      "session/prompt", "session/prompt", "session/prompt",
    ]);
    for (const reply of await t.replies()) expect(String(reply.text)).toContain("mcp:list_bots:ok");
    await expect.poll(() => /\[voice-latency\] utt=utt-0000003 .*\(warm\)/.test(t.log()), { timeout: 5_000 }).toBe(true);
    expect(t.log()).toMatch(/\[voice-latency\] utt=utt-0000001 .*\(warm\)/);
    expect(t.log()).not.toMatch(/\(cold start\)/);

    // hung up: the idle process closes, and a written turn gets its own
    await t.api("POST", `/api/bots/${t.bot.id}/voice/call`, { threadId: t.thread, callId: CALL_ID, state: "end" });
    await t.send({ text: "in writing now" });
    await expect.poll(async () => (await t.replies()).length, { timeout: 15_000 }).toBe(4);
    expect(t.processes()).toHaveLength(2);
    expect(establishing(t.rpc()).slice(7)).toEqual(["initialize", "authenticate", "session/load", "session/prompt"]);
    const effort = (argv: string[]) => (argv.includes("--reasoning-effort") ? argv[argv.indexOf("--reasoning-effort") + 1] : undefined);
    expect(t.processes().map((launch) => effort(launch.argv))).toEqual(["high", "high"]);
    expect(String((await t.replies())[3].text)).toContain("mcp:list_bots:ok");
  } finally {
    await t.close();
  }
}, 120_000);

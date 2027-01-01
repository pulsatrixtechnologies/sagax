// Call turns share the conversation engine and keep the call's interruption
// and the existing parallel task behavior.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, it } from "vitest";

import { launchVerificationServer } from "../../scripts/control-omb.ts";
const CALL_ID = "call-turn-0123456";

async function fixture(env: Record<string, string> = {}) {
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
  const received = join(dataDir, "received.jsonl");
  const gates = join(dataDir, "gates");
  mkdirSync(gates, { recursive: true });
  const wrapper = join(dataDir, "call-claude.mjs");
  writeFileSync(wrapper, [
    "#!/usr/bin/env node",
    'import { appendFileSync } from "node:fs";',
    `if (process.argv.includes("--input-format")) appendFileSync(${JSON.stringify(launches)}, JSON.stringify({ pid: process.pid, argv: process.argv.slice(2) }) + "\\n");`,
    `process.env.FAKE_CLAUDE_PROMPTS = ${JSON.stringify(received)};`,
    `process.env.FAKE_CLAUDE_GATE_DIR = ${JSON.stringify(gates)};`,
    ...Object.entries(env).map(([key, value]) => `process.env[${JSON.stringify(key)}] = ${JSON.stringify(value)};`),
    'process.stdin.on("end", () => process.exit(0));',
    `await import(${JSON.stringify(pathToFileURL(fileURLToPath(new URL("../testing/fake-claude-cli.ts", import.meta.url))).href)});`,
  ].join("\n"), { mode: 0o700 });
  await api("PATCH", "/api/instances/claude", { cli: wrapper });
  const bot = (await api("POST", "/api/bots", { name: "Quasar" }, 201)).bot;
  const thread = bot.threadId as string;
  const lines = (file: string) => (existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line)) : []);
  const launched = () => lines(launches) as Array<{ pid: number; argv: string[] }>;
  const prompts = () => (lines(received) as unknown[]).map((entry: any) => {
    const content = entry?.message?.content ?? entry;
    return typeof content === "string" ? content : JSON.stringify(content);
  });
  const messages = async (threadId = thread) => (await api("GET", `/api/threads/${threadId}/messages?limit=200`)).messages as any[];
  const replies = async () => (await messages()).filter((m) => m.role === "bot" && m.turnTerminal);
  const send = (body: Record<string, unknown>) => api("POST", `/api/bots/${bot.id}/messages`, { threadId: thread, ...body }, 202);
  const call = (state: "start" | "end") => api("POST", `/api/bots/${bot.id}/voice/call`, { threadId: thread, callId: CALL_ID, state });
  const busy = async () => Boolean((await api("GET", "/api/bots")).bots.find((entry: any) => entry.id === bot.id)?.busy);
  const open = (name: string) => writeFileSync(join(gates, name), "open");
  const arg = (argv: string[], flag: string) => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : undefined);
  const log = () => readFileSync(logPath, "utf8");
  return { server, api, bot, thread, launched, prompts, messages, replies, send, call, busy, open, arg, log };
}

const said = (turn: number, text: string) => ({ text, sendId: `send-fast-00000${turn}`, voiceCall: { callId: CALL_ID, utteranceId: `utt-fast-00${turn}` } });

it("warms and answers both call turns on the fast tier and keeps the spoken lines in the thread", async () => {
  const t = await fixture();
  try {
    await t.send({ text: "The blue lantern was repaired yesterday." });
    await expect.poll(async () => (await t.replies()).length, { timeout: 15_000 }).toBe(1);
    const written = t.launched().at(-1)!;
    const model = (await t.replies())[0].turnRun.model;
    const fast = /^claude-haiku-/;
    expect(model).not.toMatch(fast);
    // nobody chose an effort for this bot: the written turn names none
    expect(t.arg(written.argv, "--effort")).toBeUndefined();
    await t.call("start");
    for (let turn = 1; turn <= 2; turn++) {
      await t.send(said(turn, `question ${turn}`));
      await expect.poll(async () => (await t.replies()).length, { timeout: 15_000 }).toBe(1 + turn);
      const launch = t.launched().at(-1)!;
      // #6841: set_model can change a live process after launch. Check
      // the warm process and the model recorded on each answer separately.
      expect((await t.replies())[turn].turnRun.model).toMatch(fast);
      expect(t.arg(launch.argv, "--model")).toMatch(fast);
      // and its call turns reason at low (docs/voice-mode-xai.md, "Latency")
      expect(t.arg(launch.argv, "--effort")).toBe("low");
      expect(t.prompts().at(-1)).toContain(`question ${turn}`);
    }
    await t.call("end");
    await t.send({ text: "in writing now" });
    await expect.poll(async () => (await t.replies()).length, { timeout: 15_000 }).toBe(4);
    expect((await t.replies())[3].turnRun.model).toBe(model);
    const users = (await t.messages()).filter((m) => m.role === "user");
    expect(users.map((m) => m.text)).toEqual([
      "The blue lantern was repaired yesterday.", "question 1", "question 2", "in writing now",
    ]);
  } finally {
    await t.server.close();
  }
}, 90_000);

it("a barge-in cuts the answer being written, and lines said meanwhile become one turn answering the newest", async () => {
  const t = await fixture({ FAKE_CLAUDE_MODE: "slow", FAKE_CLAUDE_EXIT_DELAY_MS: "1500" });
  try {
    await t.call("start");
    await t.send(said(1, "[gate:first] tell me a long story"));
    // #6841: busy precedes session init, especially during set_model.
    // Cutting then makes the next prompt replay the story. Interrupt the
    // actual commentary while the story's final answer is still gated.
    await expect.poll(async () => (await t.messages()).some((m) =>
      m.role === "bot" && m.kind === "text" && !m.turnTerminal && String(m.text).includes("hello from fake claude")
    ), { timeout: 15_000 }).toBe(true);
    // barge-in: the page stops the turn its words cut, then sends them
    await t.api("POST", `/api/bots/${t.bot.id}/interrupt`, { threadId: t.thread, expectedUtteranceId: "utt-fast-001" });
    await t.send({ ...said(2, "stop, what time is it"), voiceCall: { ...said(2, "").voiceCall, interrupted: true } });
    await expect.poll(async () => {
      const all = await t.messages();
      const asked = all.findIndex((m) => m.role === "user" && m.text === "stop, what time is it");
      return asked >= 0 && all.slice(asked + 1).some((m) => m.role === "bot" && m.kind === "text" && String(m.text ?? "").trim());
    }, { timeout: 20_000 }).toBe(true);
    // the cut story never gets a written answer of its own (#4923, liberty
    // audit 2026-11-19 T5: #4907 had let its commentary become its answer),
    // not the one it was holding (the fake CLI writes it as "reply to: ..."
    // once its gate opens) even when the gate opens after the cut, nor what
    // it wrote before the cut, which stays as written and never turnTerminal
    t.open("first");
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    const all = await t.messages();
    const story = all.findIndex((m) => m.role === "user" && String(m.text).includes("long story"));
    const next = all.findIndex((m) => m.role === "user" && m.text === "stop, what time is it");
    expect(story).toBeGreaterThanOrEqual(0);
    expect(next).toBeGreaterThan(story);
    expect(all.slice(story + 1, next).filter((m) => m.role === "bot" && m.kind === "text" && m.turnTerminal && String(m.text ?? "").trim())).toHaveLength(0);
    expect(all.filter((m) => m.role === "bot" && m.kind === "text" && /reply to:[\s\S]*long story/.test(String(m.text ?? "")))).toHaveLength(0);

    // no pile-up: lines said while a turn is being stopped are answered by
    // ONE turn: queued, they drain together and it answers the newest with
    // the earlier as context; or the newest joins the turn the first started;
    // or, said once that turn runs, the newest starts beside it (#4216)
    await t.send(said(3, "[gate:hold] check the printer"));
    // The engine must hold the turn before the stop (#11558). Busy comes
    // first, during setup: a stop there ends at once, before the next line
    // is said, and the two lines are then two turns with an answer each.
    await expect.poll(() => t.prompts().some((prompt) => prompt.includes("check the printer")), { timeout: 15_000 }).toBe(true);
    const stopping = t.api("POST", `/api/bots/${t.bot.id}/interrupt`, { threadId: t.thread });
    await new Promise((resolve) => setTimeout(resolve, 20));
    await t.send(said(4, "the one upstairs"));
    await t.send(said(5, "is it fixed"));
    await stopping;
    // The lines said while the turn is being stopped wait in the queue; the
    // turn that answers them starts once the queue drains (#6627).
    await expect.poll(t.busy, { timeout: 20_000 }).toBe(true);
    const afterFirstLine = async () => {
      const all = await t.messages();
      return all.slice(all.findIndex((m) => m.role === "user" && m.text === "the one upstairs"));
    };
    const isAnswer = (m: any) => m.role === "bot" && m.kind === "text" && m.turnTerminal && String(m.text ?? "").trim();
    await expect.poll(async () => (await afterFirstLine()).filter(isAnswer).length, { timeout: 20_000 }).toBeGreaterThanOrEqual(1);
    await new Promise((resolve) => setTimeout(resolve, 3_000));
    const rows = await afterFirstLine();
    const answers = rows.filter(isAnswer);
    // Windows has no SIGTERM, so the fake CLI cannot be slow to stop there
    // (FAKE_CLAUDE_EXIT_DELAY_MS): the stop can settle between the two lines.
    // The second then waits for the turn that answers the first, and each line
    // gets its own answer, once and in order.
    if (process.platform === "win32" && answers.length === 2) {
      const second = rows.findIndex((m) => m.role === "user" && m.text === "is it fixed");
      expect(second).toBeGreaterThan(rows.indexOf(answers[0]));
      expect(second).toBeLessThan(rows.indexOf(answers[1]));
      expect(answers[0].text).toMatch(/\bthe one upstairs$/);
      expect(answers[1].text).toMatch(/\bis it fixed$/);
    } else expect(answers).toHaveLength(1);
    // A line can arrive before the interrupt takes effect or just after the
    // next turn starts. If it starts a parallel task, its brief must ask
    // only that line. The rest of the conversation may appear as context.
    const parallel = t.prompts().filter((prompt) => prompt.includes("[Parallel task."));
    const parallelRequests = parallel.map((prompt) => prompt.split("\nRequest:\n").at(-1));
    for (const request of parallelRequests) expect(["the one upstairs", "is it fixed"]).toContain(request);
    expect(new Set(parallelRequests).size).toBe(parallelRequests.length);
    const merged = t.prompts().filter((prompt) => prompt.includes("Before you could answer, they also said this on the call"));
    for (const prompt of merged) expect(prompt).toMatch(/\bis it fixed$/);
    // and every line stays in the conversation
    const texts = (await t.messages()).filter((m) => m.role === "user").map((m) => m.text);
    expect(texts).toEqual(expect.arrayContaining(["the one upstairs", "is it fixed"]));
  } finally {
    t.open("first");
    t.open("hold");
    await t.server.close();
  }
}, 180_000);

it("hands a heavy request to a parallel task on the bot's main model, with the conversation, and its result comes back", async () => {
  const t = await fixture({
    FAKE_CLAUDE_MCP_CALLS: JSON.stringify([{ server: "agents", tool: "start_thread", when: "take care of the export", arguments: { title: "Refactor the export", message: "Refactor the CSV export and fix its failing tests", report_back: true } }]),
  });
  try {
    await t.send({ text: "[old-1] the CSV export lives in the billing module" });
    await expect.poll(async () => (await t.replies()).length, { timeout: 15_000 }).toBe(1);
    const mainModel = t.arg(t.launched().at(-1)!.argv, "--model");
    await t.call("start");
    // #6841 routes explicit code requests before the model can call
    // start_thread. Use a conversational request to exercise that tool
    // and keep verifying its expanded brief and returned result.
    await t.send(said(1, "please take care of the export"));
    // the call turn opened a parallel task of this conversation
    await expect.poll(async () => (await t.messages()).some((m) => m.parallelTask?.role === "card"), { timeout: 20_000 }).toBe(true);
    const card = (await t.messages()).find((m) => m.parallelTask?.role === "card");
    // it ran on the bot's main model, with the conversation in its brief
    await expect.poll(() => t.launched().some((launch) => t.arg(launch.argv, "--model") === mainModel && t.prompts().some((p) => p.includes("handed off from a live phone call"))), { timeout: 20_000 }).toBe(true);
    const brief = t.prompts().find((p) => p.includes("handed off from a live phone call"))!;
    expect(brief).toContain("the CSV export lives in the billing module");
    expect(brief).toContain("Refactor the CSV export and fix its failing tests");
    // its result is posted back into the conversation, to be read aloud
    await expect.poll(async () => (await t.messages()).some((m) => m.parallelTask?.role === "result" && m.parallelTask.threadId === card.parallelTask.threadId), { timeout: 30_000 }).toBe(true);
  } finally {
    await t.server.close();
  }
}, 180_000);

import { spawn, type ChildProcess } from "node:child_process";
import { closeSync, existsSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { launchVerificationServer, runControlOmb, verificationServerEnvironment } from "../scripts/control-omb.ts";
import { waitForExit } from "./testing/cleanup.ts";
import { readHandoffs } from "./testing/handoff-rows.ts";
import { hostTimeout } from "./testing/host-timeout.ts";
import { mintInternalCapability } from "./testing/internal-capability.ts";
import { CLAUDE_SIGN_IN_EXPIRED } from "./drivers/claude-errors.ts";

const fixtureCapabilityKey = "isolated-recovery-fixture-capability-key";
const primary = { instanceId: "opencodeGo", model: "fixture/recovery" };
const backup = { instanceId: "claude", model: "claude-sonnet-5" };
const transient = { code: -32603, message: "Internal error", data: { details: "Upstream connection timed out" } };
const jsonLines = (path: string): any[] => existsSync(path)
  ? readFileSync(path, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : [];
// At boot OpenCode lists its models by opening one ACP session in this
// folder. Those calls are catalog discovery, not the turns under test.
const CATALOG_PROBE_FOLDER = ["", "providers", "opencode", "discovery"].join(sep);
const turnCalls = (path: string) => jsonLines(path).filter((call) => !String(call.cwd ?? "").endsWith(CATALOG_PROBE_FOLDER));

// The fake Codex lists its models after the server is up; a backup is only accepted once its model is offered.
async function codexModelsListed(api: (method: string, path: string) => Promise<any>) {
  await expect.poll(async () => {
    const { instances } = await api("GET", "/api/instances");
    return instances.find((instance: any) => instance.instanceId === "codex")?.models?.options?.some((option: any) => option.id === "gpt-fake-default");
  }, { timeout: 20_000 }).toBe(true);
}

async function withRecoveryFixture(
  options: { enabled?: boolean; method?: string; error?: unknown; afterOutput?: boolean; backupFails?: boolean; gated?: boolean; scripted?: boolean; claudeAuth?: "in" | "out"; codexBackup?: boolean },
  check: (fixture: {
    api: (method: string, path: string, body?: unknown, expectedStatus?: number) => Promise<any>;
    control: (...args: string[]) => Promise<any>;
    agentClient: (id: string, threadId: string) => Promise<(path: string, body: unknown) => Promise<any>>;
    awaitFailedTurn: (targetId: string, threadId: string) => Promise<void>;
    calls: () => Array<{ pid: number; method: string }>;
    backupPrompts: () => any[];
    backupReceipt: () => { argv: string[]; prompt: unknown; systemPrompt: string };
    dataDir: string; failureFile: string; gateFile: string; evidence: unknown[];
  }) => Promise<void>,
) {
  const fixture = await launchVerificationServer({}, undefined, undefined, undefined, undefined,
    options.scripted ? { scripted: true } : undefined);
  const { dataDir, url, logPath } = fixture.info;
  const failureFile = join(dataDir, "startup-failure.json");
  const gateFile = join(dataDir, "startup-release");
  const rpcFile = join(dataDir, "primary-rpc.jsonl");
  const backupFile = join(dataDir, "backup-prompts.jsonl");
  const evidence: unknown[] = [{ url, options }];
  let server: ChildProcess | undefined;
  const api = async (method: string, path: string, body?: unknown, expectedStatus?: number) => {
    const response = await fetch(url + path, {
      method, headers: { "content-type": "application/json", origin: url },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(30_000),
    });
    const result = await response.json();
    const context = `${method} ${path}: ${JSON.stringify(result)}`;
    if (expectedStatus === undefined) expect(response.ok, context).toBe(true);
    else expect(response.status, context).toBe(expectedStatus);
    return result;
  };
  const control = async (...args: string[]) => {
    const result = await runControlOmb([...args, "--url", url]) as any;
    evidence.push({ command: args, result });
    return result;
  };
  // A bot's turn calling the internal API (agent-api/await_turn, threads).
  const agentClient = async (botId: string, threadId: string): Promise<(path: string, body: unknown) => Promise<any>> => {
    const token = await mintInternalCapability(url, fixtureCapabilityKey, { botId, threadId, kind: "agents", depth: 0 });
    return async (path, body) => {
      const response = await fetch(url + "/api/internal/" + path, {
        method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify(body),
      });
      const result: any = await response.json();
      expect(response.ok, JSON.stringify(result)).toBe(true);
      return result;
    };
  };
  try {
    await waitForExit(fixture.child, { signal: "SIGTERM" });
    const configPath = join(dataDir, "config.json");
    const config = JSON.parse(readFileSync(configPath, "utf8"));
    const cli = fileURLToPath(new URL("./testing/fake-acp-cli.ts", import.meta.url));
    config.instances.history = {
      driver: "opencodeGo", displayName: "History fixture", config: { cli },
      environment: { FAKE_ACP_MODELS: primary.model, FAKE_ACP_TEXT_REPLY: "hello from fake acp" },
    };
    config.instances.opencodeGo = {
      driver: "opencodeGo", displayName: "Primary fixture", config: { cli },
      environment: {
        FAKE_ACP_MODELS: primary.model, FAKE_ACP_RPC_APPEND_FILE: rpcFile,
        FAKE_ACP_RPC_FAILURE_FILE: failureFile, FAKE_ACP_RPC_FAILURE_METHOD: options.method ?? "initialize",
        ...(options.afterOutput ? { FAKE_ACP_RPC_FAILURE_AFTER_OUTPUT: "1" } : {}),
        ...(options.gated ? { FAKE_ACP_RPC_FAILURE_GATE: gateFile } : {}),
      },
    };
    config.instances.secondary = { ...config.instances.opencodeGo, displayName: "Second startup fixture" };
    if (options.codexBackup) config.instances.codex = {
      driver: "codex", config: { cli: fileURLToPath(new URL("./testing/fake-codex-app-server.ts", import.meta.url)) },
    };
    config.instances.claude.environment = {
      ...config.instances.claude.environment,
      FAKE_CLAUDE_PROMPTS: backupFile, FAKE_CLAUDE_TOOL_CALLS: "[]",
      FAKE_CLAUDE_MODE: options.backupFails ? "not-logged-in" : "happy",
      ...(options.claudeAuth ? { FAKE_CLAUDE_AUTH: options.claudeAuth } : {}),
    };
    config.automaticRecovery = { enabled: options.enabled !== false, backup };
    writeFileSync(configPath, JSON.stringify(config));
    const log = openSync(logPath, "a", 0o600);
    server = spawn(process.execPath, ["--experimental-strip-types", fileURLToPath(new URL("./index.ts", import.meta.url))], {
      cwd: fileURLToPath(new URL("..", import.meta.url)),
      env: { ...verificationServerEnvironment({}, dataDir, Number(new URL(url).port)), SAGAX_TEST_INTERNAL_CAPABILITY_KEY: fixtureCapabilityKey }, stdio: ["ignore", log, log],
    });
    closeSync(log);
    await expect.poll(async () => {
      try { return (await fetch(url + "/api/health", { signal: AbortSignal.timeout(1_000) })).ok; } catch { return false; }
    }, { timeout: 20_000 }).toBe(true);
    // Armed once the server is up: the failure is the turns' to meet, not the
    // model discovery the server runs while it starts.
    writeFileSync(failureFile, JSON.stringify(options.error ?? transient));
    await check({
      api, control, agentClient,
      async awaitFailedTurn(targetId, threadId) {
        const { bot: observer } = await control("new-bot", "--name", "Recovery observer");
        const call = await agentClient(observer.id, observer.activeTaskId);
        const wait = (handle?: string) => call("agent-api/await_turn", { agent_id: targetId, handle, timeout_ms: 1000 });
        const latest = await wait();
        expect(latest.thread_id).toBe(threadId);
        const result = await wait(latest.handle);
        const failure = { status: "failed", finished: true, reply: "", error: `${CLAUDE_SIGN_IN_EXPIRED} Claude said: Not logged in · Please run /login` };
        expect(result).toMatchObject(failure);
        expect(latest).toMatchObject(failure);
      },
      calls: () => turnCalls(rpcFile), backupPrompts: () => jsonLines(backupFile),
      backupReceipt: () => {
        const { argv, prompt, systemPrompt } = JSON.parse(readFileSync(fixture.fixtureDumpPath, "utf8"));
        return { argv, prompt, systemPrompt };
      },
      dataDir, failureFile, gateFile, evidence,
    });
  } finally {
    evidence.push({ calls: jsonLines(rpcFile), backupPrompts: jsonLines(backupFile) });
    const evidencePath = `${logPath}.automatic-recovery.json`;
    writeFileSync(evidencePath, JSON.stringify(evidence, null, 2));
    await waitForExit(server, { signal: "SIGTERM" });
    await fixture.close();
    console.info(JSON.stringify({ logPath, evidencePath, fixtureRemoved: !existsSync(dataDir) }));
  }
}

it("recovers once on the same thread with its history and permissions, leaving the bot default and sibling unchanged", async () => {
  await withRecoveryFixture({}, async ({ api, control, calls, backupPrompts, backupReceipt, evidence }) => {
    const { bot } = await control("new-bot", "--name", "Recover in place");
    const threadId = bot.activeTaskId;
    const route = `/api/bots/${bot.id}/tasks/${threadId}`;
    const send = (text: string) => control("send", "--bot", bot.id, "--task", threadId, "--text", text);
    const wait = () => control("wait", "--bot", bot.id, "--task", threadId, "--timeout", "30");
    await api("PATCH", route, { modelSelection: { ...primary, instanceId: "history" }, approvalMode: "ask" });
    await send("REMEMBER_AUTOMATIC_RECOVERY_7Q");
    expect((await wait()).status).toBe("settled");
    await api("PATCH", route, { modelSelection: primary, updateBotDefault: true });
    const { task: sibling } = await api("POST", `/api/bots/${bot.id}/tasks`, { title: "Sibling keeps primary" });
    const state = async () => (await api("GET", "/api/bots")).bots.find((entry: any) => entry.id === bot.id);
    const before = await state();
    const beforeTask = before.tasks.find((task: any) => task.threadId === threadId);
    const text = "RECOVER_THIS_WORK_ONCE_8R";
    await send(text);
    expect((await wait()).status).toBe("settled");
    expect(calls().filter((call) => call.method === "initialize.error")).toHaveLength(1);
    expect(calls().filter((call) => call.method === "session/prompt")).toHaveLength(0);
    expect(backupPrompts()).toHaveLength(1);
    const receipt = backupReceipt();
    const prompt = JSON.stringify(receipt.prompt);
    expect(prompt).toContain("REMEMBER_AUTOMATIC_RECOVERY_7Q");
    expect(prompt).toContain("hello from fake acp");
    expect(prompt.split(text)).toHaveLength(2);
    expect(receipt.argv[receipt.argv.indexOf("--permission-mode") + 1]).toBe("default");
    const messages = (await api("GET", `/api/threads/${threadId}/messages?limit=100`)).messages as any[];
    expect(messages.filter((message) => message.role === "user" && message.text === text)).toHaveLength(1);
    expect(messages.find((message) => message.role === "user" && message.text === text).requestPending).toBe(false);
    expect(messages.filter((message) => message.tool?.name?.startsWith("recovery:"))).toHaveLength(1);
    expect(messages.findLast((message) => message.role === "bot" && message.kind === "text")).toMatchObject({
      text: "hello from fake claude", turnSucceeded: true,
    });
    const after = await state();
    const task = after.tasks.find((entry: any) => entry.threadId === threadId);
    expect(task).toMatchObject({ modelSelection: backup, busy: false });
    expect(task.approvalMode).toBe(beforeTask.approvalMode);
    expect(task.alwaysAllow).toEqual(beforeTask.alwaysAllow);
    expect(after.modelSelection).toEqual(primary);
    expect(after.approvalMode).toBe(before.approvalMode);
    expect(after.tasks.find((entry: any) => entry.threadId === sibling.threadId).modelSelection).toEqual(primary);
    await control("messages", "--bot", bot.id, "--task", threadId, "--limit", "20");
    evidence.push({ beforeTask, task, messages, receipt });
  });
}, 90_000);

it("does not run the configured backup of an Auto bot when that backup's engine is signed out", async () => {
  // Claude reports signed out, so Auto cannot move the turn there itself:
  // the chain is the bot's own engine only. Since a thread whose model can't
  // run follows its bot (healThreadModel, #2401) a signed-out backup is not a
  // place to run either: recovery is tried once, the thread gives way to the
  // bot's model with a notice, and the turn fails on the engine's own error.
  await withRecoveryFixture({ claudeAuth: "out" }, async ({ api, control, calls, backupPrompts, evidence }) => {
    const { bot } = await control("new-bot", "--name", "Auto recovers");
    const threadId = bot.activeTaskId;
    await api("PATCH", `/api/bots/${bot.id}/tasks/${threadId}`, { modelSelection: { ...primary, auto: true }, updateBotDefault: true, approvalMode: "ask" });
    const text = "AUTO_CHAIN_SPENT_RECOVER_4K";
    await control("send", "--bot", bot.id, "--task", threadId, "--text", text);
    expect((await control("wait", "--bot", bot.id, "--task", threadId, "--timeout", "30")).status).toBe("failed");
    expect(calls().filter((call) => call.method === "initialize.error").length).toBeGreaterThanOrEqual(1);
    expect(backupPrompts()).toHaveLength(0);
    const messages = (await api("GET", `/api/threads/${threadId}/messages?limit=100`)).messages as any[];
    evidence.push({ messages });
    expect(messages.filter((message) => message.tool?.name?.startsWith("recovery:"))).toHaveLength(1);
    expect(messages.filter((message) => message.tool?.name?.startsWith("notice: This thread's model") && message.tool.name.includes("isn't available"))).toHaveLength(1);
    expect(messages.findLast((message) => message.role === "bot" && message.kind === "activity")?.tool?.name).toMatch(/^error: /);
    const after = (await api("GET", "/api/bots")).bots.find((entry: any) => entry.id === bot.id);
    // The bot keeps Auto; the thread follows it again.
    expect(after.modelSelection).toEqual({ ...primary, auto: true });
  });
}, 90_000);

it("recovers a coordinated specialist and returns its result to the Chief exactly once", async () => {
  await withRecoveryFixture({ scripted: true }, async ({ api, control, calls, dataDir, evidence }) => {
    const { bot: chief } = await control("new-bot", "--name", "Recovery Chief", "--section", "Leadership");
    const { bot: specialist } = await control("new-bot", "--name", "Recovery specialist", "--section", "Engineering");
    await api("PATCH", `/api/bots/${chief.id}`, {
      chiefOfStaff: true, managedSections: ["Engineering"], acknowledgePeerScope: true,
    });
    await api("PATCH", `/api/bots/${specialist.id}/tasks/${specialist.activeTaskId}`, {
      modelSelection: primary, updateBotDefault: true, approvalMode: "ask",
    });
    const brief = "VERIFY_RECOVERED_SPECIALIST_2W";
    const specialistReply = "SPECIALIST_BACKUP_VERIFIED_3X";
    const finalReply = "Chief received the recovered specialist result";
    const planPath = join(dataDir, "room-plan.json");
    writeFileSync(planPath, JSON.stringify({
      [chief.id]: { turns: [
        { steps: [{ arguments: { bot_ids: [specialist.id], request_key: "recovery-check", message: brief } }], reply: "Assigned the recovery check" },
        { expectContextIncludes: [specialistReply], reply: finalReply },
      ] },
      [specialist.id]: { turns: [{ expectContextIncludes: [brief], reply: specialistReply }] },
    }));
    await control("send", "--bot", chief.id, "--task", chief.activeTaskId, "--text", "Ask Engineering to verify this task and report the result.");
    expect((await control("wait", "--bot", chief.id, "--task", chief.activeTaskId, "--timeout", "30")).status).toBe("settled");
    const nodes = readHandoffs(dataDir);
    evidence.push({ nodes });
    expect(nodes).toHaveLength(2);
    expect(nodes.every((node) => !node.groupId && node.status === "completed" && node.reported)).toBe(true);
    const child = nodes.find((node) => node.botId === specialist.id)!;
    expect(child.result).toBe(specialistReply);
    expect(nodes.find((node) => node.botId === chief.id)!.executions).toBe(2);
    const turns = jsonLines(`${planPath}.evidence.jsonl`);
    expect(turns.filter((turn) => turn.botId === chief.id)).toHaveLength(2);
    expect(turns.filter((turn) => turn.botId === specialist.id)).toHaveLength(1);
    expect(turns.find((turn) => turn.botId === specialist.id)).toMatchObject({
      // the delegated thread starts at the specialist's own default: Full access since #2111
      threadId: child.threadId, model: backup.model, permissionMode: "full",
    });
    expect(calls().filter((call) => call.method === "initialize.error")).toHaveLength(1);
    expect(calls().some((call) => call.method === "session/prompt")).toBe(false);
    const chiefMessages = (await api("GET", `/api/threads/${chief.activeTaskId}/messages?limit=100`)).messages as any[];
    expect(chiefMessages.filter((message) => message.text === finalReply)).toHaveLength(1);
    expect(chiefMessages.filter((message) => message.roomRequest?.id === child.id && message.roomRequest.phase === "result")).toHaveLength(1);
    const specialistMessages = (await api("GET", `/api/threads/${child.threadId}/messages?limit=100`)).messages as any[];
    evidence.push({ chiefMessages, specialistMessages, turns });
    expect(specialistMessages.filter((message) => message.text === specialistReply)).toHaveLength(1);
    expect(specialistMessages.filter((message) => message.roomRequest?.id === child.id && message.roomRequest.phase === "request" && message.text?.includes(brief))).toHaveLength(1);
    expect(specialistMessages.some((message) => message.role === "user")).toBe(false);
    expect(specialistMessages.filter((message) => message.tool?.name?.startsWith("recovery:"))).toHaveLength(1);
    const fleet = await api("GET", "/api/bots");
    expect(fleet.groups).toEqual([]);
    const after = fleet.bots.find((bot: any) => bot.id === specialist.id);
    expect(after.modelSelection).toEqual(primary);
    const childTask = after.tasks.find((task: any) => task.threadId === child.threadId);
    expect(childTask).toMatchObject({ modelSelection: backup, busy: false });
    // #4200: the Ask chosen from the specialist's conversation is the bot's
    // level; the Chief's Full comes down on the hand-off it opened, and only
    // as a Primary Bot's hand-off ("delegated")
    expect(after).toMatchObject({ approvalMode: "ask" });
    expect([undefined, "delegated"]).toContain(childTask.approvalOwn);
    expect(after.tasks.find((task: any) => task.threadId === specialist.activeTaskId).modelSelection).toEqual(primary);
    expect(fleet.bots.find((bot: any) => bot.id === chief.id)).toMatchObject({ busy: false, waitingForTeammates: false });
    await control("messages", "--bot", chief.id, "--task", chief.activeTaskId, "--limit", "20");
    await control("messages", "--bot", specialist.id, "--task", child.threadId, "--limit", "20");
  });
}, 90_000);

it("uses the ordered bot list only for proven pre-prompt failures and leaves defaults and siblings unchanged", async () => {
  await withRecoveryFixture({}, async ({ api, control, calls, backupPrompts, evidence }) => {
    const { bot } = await control("new-bot", "--name", "Ordered startup fallback");
    const threadId = bot.activeTaskId;
    await api("PATCH", `/api/bots/${bot.id}/tasks/${threadId}`, { modelSelection: primary, updateBotDefault: true });
    const { task: sibling } = await api("POST", `/api/bots/${bot.id}/tasks`, { title: "Unchanged sibling" });
    await api("PATCH", `/api/bots/${bot.id}`, { fallback: [{ instanceId: "secondary", model: primary.model }, backup] });
    const text = "ORDERED_STARTUP_ONLY_3F";
    await control("send", "--bot", bot.id, "--task", threadId, "--text", text);
    expect((await control("wait", "--bot", bot.id, "--task", threadId, "--timeout", "30")).status).toBe("settled");
    expect(calls().filter(call => call.method === "initialize.error")).toHaveLength(2);
    expect(calls().filter(call => call.method === "session/prompt")).toHaveLength(0);
    expect(backupPrompts()).toHaveLength(1);
    const after = (await api("GET", "/api/bots")).bots.find((entry: any) => entry.id === bot.id);
    expect(after.modelSelection).toEqual(primary);
    expect(after.tasks.find((task: any) => task.threadId === sibling.threadId).modelSelection).toEqual(primary);
    expect(after.tasks.find((task: any) => task.threadId === threadId)).toMatchObject({ modelSelection: backup, busy: false });
    const { messages } = await control("messages", "--bot", bot.id, "--task", threadId, "--limit", "30");
    expect(messages.filter((message: any) => message.role === "user" && message.text === text)).toHaveLength(1);
    expect(messages.filter((message: any) => message.tool?.name?.startsWith("recovery:"))).toHaveLength(2);
    evidence.push({ after, messages });
  });
}, 90_000);

it.each([
  { name: "disabled", enabled: false },
  { name: "prompt already accepted", method: "session/prompt" },
  { name: "partial output", method: "session/prompt", afterOutput: true },
  { name: "authentication failure", error: { code: -32603, message: "Authentication required: invalid API key" }, signedOut: true },
])("does not automatically replay when $name", async ({ name: _name, signedOut, ...options }) => {
  await withRecoveryFixture(options, async ({ api, control, calls, backupPrompts }) => {
    const { bot } = await control("new-bot", "--name", "No replay");
    const threadId = bot.activeTaskId;
    await api("PATCH", `/api/bots/${bot.id}/tasks/${threadId}`, { modelSelection: primary, updateBotDefault: true });
    await api("PATCH", `/api/bots/${bot.id}`, { fallback: [{ instanceId: "secondary", model: primary.model }, backup] });
    await control("send", "--bot", bot.id, "--task", threadId, "--text", "DO_NOT_REPLAY_THIS_9S");
    // The control surface calls a partial-output failure settled; the
    // transcript's terminal error is the failure evidence in that case.
    expect((await control("wait", "--bot", bot.id, "--task", threadId, "--timeout", "30")).status)
      .toBe(options.afterOutput ? "settled" : "failed");
    expect(backupPrompts()).toHaveLength(0);
    // A refused sign-in is not automatic recovery's to replay. It is the
    // signed-out carry-on's (#4888, working since #4907): the refused message
    // goes once to the person's own next backup, the bot's fallback (the
    // second startup fixture, which refuses the same way), never a third time.
    const errors = calls().filter((call) => call.method.endsWith(".error"));
    expect(errors).toHaveLength(signedOut ? 2 : 1);
    expect(new Set(errors.map((call) => call.pid)).size).toBe(errors.length);
    const state = (await api("GET", "/api/bots")).bots.find((entry: any) => entry.id === bot.id);
    expect(state.tasks.find((task: any) => task.threadId === threadId)).toMatchObject({ modelSelection: primary, busy: false });
    const { messages } = await control("messages", "--bot", bot.id, "--task", threadId, "--limit", "20");
    expect(messages.filter((message: any) => message.role === "user" && message.text === "DO_NOT_REPLAY_THIS_9S")).toHaveLength(1);
    expect(messages.some((message: any) => message.tool?.ok === false)).toBe(true);
    expect(messages.some((message: any) => message.tool?.name?.startsWith("recovery:"))).toBe(false);
    expect(messages.filter((message: any) => /signed out, so Second startup fixture took over this turn/.test(message.tool?.name ?? ""))).toHaveLength(signedOut ? 1 : 0);
  });
}, 90_000);

it("rejects missing or unavailable backup settings through the API without changing the saved recovery choice", async () => {
  await withRecoveryFixture({ enabled: false }, async ({ api, evidence }) => {
    const before = (await api("GET", "/api/config")).automaticRecovery;
    const missing = await api("PUT", "/api/config", { automaticRecovery: { enabled: true } }, 400);
    expect(missing.error).toMatch(/backup|automaticRecovery/i);
    const unavailable = await api("PUT", "/api/config", {
      automaticRecovery: { enabled: true, backup: { instanceId: "missing-fixture-engine", model: "missing-model" } },
    }, 400);
    expect(unavailable.error).toMatch(/unavailable/i);
    expect((await api("GET", "/api/config")).automaticRecovery).toEqual(before);
    const allowed = { enabled: true, backup };
    await api("PUT", "/api/config", { automaticRecovery: allowed });
    expect((await api("GET", "/api/config")).automaticRecovery).toEqual(allowed);
    await api("PUT", "/api/config", { automaticRecovery: { enabled: false } });
    expect((await api("GET", "/api/config")).automaticRecovery).toEqual({ enabled: false });
    evidence.push({ rejectedSettings: [missing, unavailable], acceptedSettings: allowed });
  });
}, 90_000);

it("reports a terminal sign-in refusal when no other account can answer a startup failure", async () => {
  await withRecoveryFixture({ backupFails: true }, async ({ awaitFailedTurn, api, control, calls, backupPrompts }) => {
    const { bot } = await control("new-bot", "--name", "One backup attempt");
    const threadId = bot.activeTaskId;
    await api("PATCH", `/api/bots/${bot.id}/tasks/${threadId}`, { modelSelection: primary, updateBotDefault: true });
    await control("send", "--bot", bot.id, "--task", threadId, "--text", "ONLY_ONE_BACKUP_4T");
    expect((await control("wait", "--bot", bot.id, "--task", threadId, "--timeout", "30")).status).toBe("failed");
    expect(backupPrompts()).toHaveLength(1);
    expect(calls().filter((call) => call.method === "initialize.error")).toHaveLength(1);
    const { messages } = await control("messages", "--bot", bot.id, "--task", threadId, "--limit", "20");
    expect(messages.filter((message: any) => message.role === "user" && message.text === "ONLY_ONE_BACKUP_4T")).toHaveLength(1);
    // #2013: the message box says the refused sign-in with its Connect action
    // and the chat stays quiet; #6089: await_turn still says why (M-20261129-059).
    expect(messages.map((message: any) => message.tool).filter((tool: any) => tool?.ok === false)).toEqual([]);
    expect(await api("GET", `/api/bots/${bot.id}/send-state?threadId=${threadId}`)).toMatchObject({
      block: {
        reason: "engine_signed_out",
        advisory: true,
        refusal: {
          kind: "signed_out",
          cause: `${CLAUDE_SIGN_IN_EXPIRED} Claude said: Not logged in · Please run /login`,
        },
      },
    });
    await awaitFailedTurn(bot.id, threadId);
  });
}, 90_000);

it.each(["workspace", "bot"])("uses the configured %s backup when Claude refuses a turn because it is signed out", async scope => {
  await withRecoveryFixture({ backupFails: true, codexBackup: true }, async ({ api, control, backupPrompts, evidence }) => {
    const healthy = { instanceId: "codex", model: "gpt-fake-default" };
    await codexModelsListed(api);
    await api("PUT", "/api/config", { automaticRecovery: { enabled: true, backup: healthy } });
    const { bot } = await control("new-bot", "--name", "Signed out primary");
    const threadId = bot.activeTaskId;
    await api("PATCH", `/api/bots/${bot.id}/tasks/${threadId}`, {
      modelSelection: backup, updateBotDefault: true, approvalMode: "ask",
    });
    if (scope === "bot") await api("PATCH", `/api/bots/${bot.id}`, {
      fallback: [{ ...backup, model: "claude-opus-5" }, healthy],
    });
    const { task: sibling } = await api("POST", `/api/bots/${bot.id}/tasks`, { title: "Sibling keeps Claude" });
    const text = "RECOVER_SIGNED_OUT_CLAUDE_7A";
    await control("send", "--bot", bot.id, "--task", threadId, "--text", text);
    const wait = await control("wait", "--bot", bot.id, "--task", threadId, "--timeout", "30");
    await control("messages", "--bot", bot.id, "--task", threadId, "--limit", "30");
    const { messages } = await api("GET", `/api/threads/${threadId}/messages?limit=100`);
    const after = (await api("GET", "/api/bots")).bots.find((entry: any) => entry.id === bot.id);
    evidence.push({ wait, messages, after });
    expect(wait.status).toBe("settled");
    expect(backupPrompts()).toHaveLength(1);
    expect(messages.filter((message: any) => message.role === "user" && message.text === text)).toHaveLength(1);
    expect(messages.filter((message: any) => message.tool?.name?.startsWith("recovery:"))).toHaveLength(1);
    expect(messages.find((message: any) => message.tool?.name?.startsWith("recovery:"))?.tool.name).toContain("is signed out");
    expect(messages.some((message: any) => message.tool?.ok === false)).toBe(false);
    expect(messages.find((message: any) => message.role === "user" && message.text === text)?.requestPending).toBe(false);
    expect(messages.findLast((message: any) => message.role === "bot" && message.kind === "text"))
      .toMatchObject({ text: "done from fake codex", turnSucceeded: true });
    expect(after.modelSelection).toEqual(backup);
    expect(after.tasks.find((task: any) => task.threadId === sibling.threadId).modelSelection).toEqual(backup);
    expect(after.tasks.find((task: any) => task.threadId === threadId))
      .toMatchObject({ modelSelection: healthy, busy: false });
    // #4200: the level is the bot's, never a copy on the conversation
    expect(after.approvalMode).toBe("ask");
  });
}, 90_000);

it("reports a terminal sign-in refusal when no eligible account can answer", async () => {
  await withRecoveryFixture({ backupFails: true, codexBackup: true }, async ({ awaitFailedTurn, api, control }) => {
    await codexModelsListed(api);
    await api("PUT", "/api/config", { automaticRecovery: { enabled: false, backup: { instanceId: "codex", model: "gpt-fake-default" } } });
    const { bot } = await control("new-bot", "--name", "Sign in manually");
    const threadId = bot.activeTaskId;
    await api("PATCH", `/api/bots/${bot.id}/tasks/${threadId}`, { modelSelection: backup, approvalMode: "ask" });
    await control("send", "--bot", bot.id, "--text", "NO_SIGN_OUT_RECOVERY_4B");
    expect((await control("wait", "--bot", bot.id, "--timeout", "30")).status).toBe("failed");
    const { messages } = await control("messages", "--bot", bot.id, "--limit", "30");
    expect(messages.filter((message: any) => message.tool?.name?.startsWith("recovery:"))).toHaveLength(0);
    // #2013: the message box says the refused sign-in with its Connect action
    // and the chat stays quiet; #6089: await_turn still says why (M-20261129-059).
    expect(messages.map((message: any) => message.tool).filter((tool: any) => tool?.ok === false)).toEqual([]);
    expect(await api("GET", `/api/bots/${bot.id}/send-state?threadId=${threadId}`)).toMatchObject({
      block: {
        reason: "engine_signed_out",
        advisory: true,
        refusal: {
          kind: "signed_out",
          cause: `${CLAUDE_SIGN_IN_EXPIRED} Claude said: Not logged in · Please run /login`,
        },
      },
    });
    await awaitFailedTurn(bot.id, threadId);
  });
}, 90_000);

it("keeps the send_to_bot handle on the delegated refusal after a later successful turn", async () => {
  await withRecoveryFixture({ backupFails: true, codexBackup: true }, async ({ api, control, agentClient }) => {
    await codexModelsListed(api);
    await api("PUT", "/api/config", { automaticRecovery: { enabled: false } });
    const { bot: sender } = await control("new-bot", "--name", "Delegating bot");
    const { bot: target } = await control("new-bot", "--name", "Receiving bot");
    await api("PATCH", `/api/bots/${sender.id}`, { chiefOfStaff: true, acknowledgePeerScope: true });
    await api("PATCH", `/api/bots/${target.id}/tasks/${target.activeTaskId}`, { modelSelection: backup, updateBotDefault: true });
    const call = await agentClient(sender.id, sender.activeTaskId);
    const sent = await call("threads", { toBotId: target.id, title: "Delegation", message: "First request", oneWay: true, priority: "now" });
    expect(sent).toMatchObject({ handle: expect.any(String), threadId: expect.any(String) });
    const wait = () => call("agent-api/await_turn", { agent_id: target.id, handle: sent.handle, timeout_ms: 0 });
    const failure = { status: "failed", finished: true, error: expect.stringContaining(CLAUDE_SIGN_IN_EXPIRED), reply: "" };
    await expect.poll(wait, { timeout: 20_000 }).toMatchObject(failure);
    await api("PATCH", `/api/bots/${target.id}/tasks/${sent.threadId}`, { modelSelection: { instanceId: "codex", model: "gpt-fake-default" } });
    await control("send", "--bot", target.id, "--task", sent.threadId, "--text", "Second request");
    expect((await control("wait", "--bot", target.id, "--task", sent.threadId, "--timeout", "30")).status).toBe("settled");
    expect(await wait()).toMatchObject(failure);
  });
}, 90_000);

it.each(["Stop", "new message"])("does not recover a superseded turn after %s", async (action) => {
  await withRecoveryFixture({ gated: true }, async ({ api, control, calls, backupPrompts, failureFile, gateFile }) => {
    const { bot } = await control("new-bot", "--name", "Respect changed intent");
    const threadId = bot.activeTaskId;
    await api("PATCH", `/api/bots/${bot.id}/tasks/${threadId}`, { modelSelection: primary, updateBotDefault: true });
    const pendingSend = control("send", "--bot", bot.id, "--task", threadId, "--text", "SUPERSEDED_WORK_5U");
    await expect.poll(() => calls().some((call) => call.method === "initialize"), { timeout: hostTimeout(20_000) }).toBe(true);
    if (action === "Stop") await control("interrupt", "--bot", bot.id, "--task", threadId);
    else await control("send", "--bot", bot.id, "--task", threadId, "--text", "NEW_INTENT_6V");
    // The process already holds the first failure. A new process will work;
    // this distinguishes draining the new message from replaying the old one.
    rmSync(failureFile);
    writeFileSync(gateFile, "release");
    await pendingSend;
    if (action === "Stop") await control("send", "--bot", bot.id, "--task", threadId, "--text", "NEW_INTENT_6V");
    const state = async () => (await api("GET", "/api/bots")).bots.find((entry: any) => entry.id === bot.id);
    await expect.poll(() => calls().filter((call) => call.method === "session/prompt.result").length, { timeout: hostTimeout(20_000) }).toBe(1);
    expect((await control("wait", "--bot", bot.id, "--task", threadId, "--timeout", "30")).status).toBe("settled");
    expect(backupPrompts()).toHaveLength(0);
    expect((await state()).tasks.find((task: any) => task.threadId === threadId)).toMatchObject({ modelSelection: primary, busy: false });
    const { messages } = await control("messages", "--bot", bot.id, "--task", threadId, "--limit", "20");
    for (const text of ["SUPERSEDED_WORK_5U", "NEW_INTENT_6V"]) {
      expect(messages.filter((message: any) => message.role === "user" && message.text === text)).toHaveLength(1);
    }
  });
}, hostTimeout(90_000));

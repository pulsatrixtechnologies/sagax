import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { launchVerificationServer, runControlOmb } from "../scripts/control-omb.ts";
import { readHandoffs } from "./testing/handoff-rows.ts";
import { hostTimeout } from "./testing/host-timeout.ts";
import { mintInternalCapability } from "./testing/internal-capability.ts";

const fixtureCapabilityKey = "isolated-recovery-fixture-capability-key";
const primary = { instanceId: "opencodeGo", model: "fixture/recovery" };
const backup = { instanceId: "claude", model: "claude-sonnet-5" };
const spare = { ...backup, instanceId: "claudeSpare" };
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

function recoveryFiles(dataDir: string) {
  const failureFile = join(dataDir, "startup-failure.json");
  const gateFile = join(dataDir, "startup-release");
  const rpcFile = join(dataDir, "primary-rpc.jsonl");
  const backupFile = join(dataDir, "backup-prompts.jsonl");
  const spareFile = join(dataDir, "spare-prompts.jsonl");
  const codexFile = join(dataDir, "codex-startup.jsonl");
  return { failureFile, gateFile, rpcFile, backupFile, spareFile, codexFile };
}

async function withRecoveryFixture(
  options: { enabled?: boolean; method?: string; error?: unknown; afterOutput?: boolean; backupFails?: boolean; gated?: boolean; scripted?: boolean; claudeAuth?: "in" | "out"; codexBackup?: boolean; spareAccount?: "ready" | "refuses" },
  check: (fixture: {
    api: (method: string, path: string, body?: unknown, expectedStatus?: number) => Promise<any>;
    control: (...args: string[]) => Promise<any>;
    agentClient: (id: string, threadId: string) => Promise<(path: string, body: unknown) => Promise<any>>;
    awaitFailedTurn: (targetId: string, threadId: string) => Promise<void>;
    calls: () => Array<{ pid: number; method: string }>;
    backupPrompts: () => any[];
    sparePrompts: () => any[];
    codexTurns: () => any[];
    backupReceipt: () => { argv: string[]; prompt: unknown; systemPrompt: string };
    dataDir: string; failureFile: string; gateFile: string; evidence: unknown[];
  }) => Promise<void>,
) {
  const fixture = await launchVerificationServer(
    { SAGAX_TEST_INTERNAL_CAPABILITY_KEY: fixtureCapabilityKey }, undefined, undefined, undefined, undefined,
    options.scripted ? { scripted: true } : undefined, [], undefined, undefined, { prepareDataDir },
  );
  const { dataDir, url, logPath } = fixture.info;
  const { failureFile, gateFile, rpcFile, backupFile, spareFile, codexFile } = recoveryFiles(dataDir);
  const evidence: unknown[] = [{ url, options }];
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
  function prepareDataDir(dataDir: string) {
    const { failureFile, gateFile, rpcFile, backupFile, spareFile, codexFile } = recoveryFiles(dataDir);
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
      environment: { FAKE_CODEX_STARTUP_LOG: codexFile },
    };
    config.instances.claude.environment = {
      ...config.instances.claude.environment,
      FAKE_CLAUDE_PROMPTS: backupFile, FAKE_CLAUDE_TOOL_CALLS: "[]",
      FAKE_CLAUDE_MODE: options.backupFails ? "not-logged-in" : "happy",
      ...(options.claudeAuth ? { FAKE_CLAUDE_AUTH: options.claudeAuth } : {}),
    };
    if (options.spareAccount) config.instances[spare.instanceId] = {
      ...config.instances.claude, displayName: "Spare account fixture",
      environment: {
        ...config.instances.claude.environment,
        FAKE_CLAUDE_PROMPTS: spareFile,
        FAKE_CLAUDE_MODE: options.spareAccount === "refuses" ? "not-logged-in" : "happy",
      },
    };
    config.automaticRecovery = { enabled: options.enabled !== false, backup };
    writeFileSync(configPath, JSON.stringify(config));
  }

  try {
    // Health can go green before discovery finishes. The account pool filters
    // by model before breaking ties by preference, so a partial catalog can
    // send history to a failing account or a failure case to healthy history.
    await expect.poll(async () => {
      const { instances } = await api("GET", "/api/instances") as {
        instances: Array<{ instanceId: string; models?: { options: Array<{ id: string }> } }>;
      };
      return instances.filter(instance => instance.models?.options?.some(option => option.id === primary.model))
        .map(instance => instance.instanceId);
    }, { timeout: 20_000 }).toEqual(expect.arrayContaining(["history", primary.instanceId, "secondary"]));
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
        const failure = { status: "failed", finished: true, reply: "", error: "Reconnect your account to continue.", reason: "signed_out" };
        expect(result).toMatchObject(failure);
        expect(latest).toMatchObject(failure);
      },
      calls: () => turnCalls(rpcFile), backupPrompts: () => jsonLines(backupFile), sparePrompts: () => jsonLines(spareFile),
      codexTurns: () => jsonLines(codexFile).filter((call) => call.event === "turn/start"),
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
    // The history turn must not consume the failure or recover on the backup.
    expect(calls()).toHaveLength(0);
    expect(backupPrompts()).toHaveLength(0);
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
])("honors the recovery policy for $name", async ({ name: _name, signedOut, ...options }) => {
  await withRecoveryFixture(options, async ({ api, control, calls, backupPrompts }) => {
    const { bot } = await control("new-bot", "--name", "No replay");
    const threadId = bot.activeTaskId;
    await api("PATCH", `/api/bots/${bot.id}/tasks/${threadId}`, { modelSelection: primary, updateBotDefault: true });
    await api("PATCH", `/api/bots/${bot.id}`, { fallback: [{ instanceId: "secondary", model: primary.model }, backup] });
    await control("send", "--bot", bot.id, "--task", threadId, "--text", "DO_NOT_REPLAY_THIS_9S");
    // The control surface calls a partial-output failure settled; the
    // transcript's terminal error is the failure evidence in that case.
    if (signedOut) {
      await expect.poll(async () => (await api("GET", `/api/threads/${threadId}/messages?limit=100`)).messages
        .some((message: any) => message.text === "hello from fake acp" && message.turnSucceeded === true), { timeout: 30_000 }).toBe(true);
      expect((await control("wait", "--bot", bot.id, "--task", threadId, "--timeout", "30")).status).toBe("settled");
    } else {
      expect((await control("wait", "--bot", bot.id, "--task", threadId, "--timeout", "30")).status)
        .toBe(options.afterOutput ? "settled" : "failed");
    }
    expect(backupPrompts()).toHaveLength(0);
    const attempts = calls();
    const prompts = attempts.filter((call) => call.method === "session/prompt");
    expect(prompts).toHaveLength(options.method ? 1 : 0);
    const errors = attempts.filter((call) => call.method.endsWith(".error"));
    if (options.method) expect(errors[0]).toMatchObject({ pid: prompts[0]!.pid, method: "session/prompt.error" });
    expect(errors).toHaveLength(signedOut ? 2 : 1);
    expect(new Set(errors.map((call) => call.pid)).size).toBe(errors.length);
    const state = (await api("GET", "/api/bots")).bots.find((entry: any) => entry.id === bot.id);
    expect(state.tasks.find((task: any) => task.threadId === threadId)).toMatchObject({ modelSelection: primary, busy: false });
    const { messages } = await api("GET", `/api/threads/${threadId}/messages?limit=100`);
    expect(messages.filter((message: any) => message.role === "user" && message.text === "DO_NOT_REPLAY_THIS_9S")).toHaveLength(1);
    expect(messages.filter((message: any) => message.tool?.ok === false)).toHaveLength(signedOut ? 0 : 1);
    expect(messages.some((message: any) => message.kind === "access" || message.tool?.name?.startsWith("recovery:"))).toBe(false);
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

function expectReconnectLine(messages: any[]) {
  const failures = messages.filter((message) => message.tool?.ok === false);
  expect(failures).toHaveLength(1);
  expect(failures[0].tool).toMatchObject({ name: "error: Reconnect your account to continue.",
    limitFailover: { kind: "exhausted", cause: "signed_out" } });
  expect(messages.some((message) => message.kind === "access")).toBe(false);
}

it("continues quietly on another account when a startup backup refuses sign-in", async () => {
  await withRecoveryFixture({ backupFails: true, spareAccount: "ready" }, async ({ api, control, calls, backupPrompts, sparePrompts }) => {
    const { bot } = await control("new-bot", "--name", "Recover startup");
    const threadId = bot.activeTaskId;
    await api("PATCH", `/api/bots/${bot.id}/tasks/${threadId}`, { modelSelection: primary, updateBotDefault: true });
    const text = "RECOVER_BACKUP_SIGN_IN_4T";
    await control("send", "--bot", bot.id, "--task", threadId, "--text", text);
    expect((await control("wait", "--bot", bot.id, "--task", threadId, "--timeout", "30")).status).toBe("settled");
    expect(backupPrompts()).toHaveLength(1);
    expect(sparePrompts()).toHaveLength(1);
    expect(calls().filter((call) => call.method === "initialize.error")).toHaveLength(1);
    const { messages } = await api("GET", `/api/threads/${threadId}/messages?limit=100`);
    expect(messages.filter((message: any) => message.role === "user" && message.text === text)).toHaveLength(1);
    expect(messages.filter((message: any) => message.tool?.name?.startsWith("recovery:"))).toHaveLength(1);
    expect(messages.some((message: any) => message.kind === "access" || message.tool?.ok === false)).toBe(false);
    expect(messages.findLast((message: any) => message.role === "bot" && message.kind === "text"))
      .toMatchObject({ text: "hello from fake claude", turnSucceeded: true });
  });
}, 90_000);

it("continues quietly on another account with automatic recovery disabled", async () => {
  await withRecoveryFixture({ enabled: false, backupFails: true, spareAccount: "ready" }, async ({ api, control, backupPrompts, sparePrompts }) => {
    const { bot } = await control("new-bot", "--name", "Account rotation");
    const threadId = bot.activeTaskId;
    await api("PATCH", `/api/bots/${bot.id}/tasks/${threadId}`, { modelSelection: backup, updateBotDefault: true, approvalMode: "ask" });
    const text = "ROTATE_SIGN_IN_4B";
    await control("send", "--bot", bot.id, "--task", threadId, "--text", text);
    expect((await control("wait", "--bot", bot.id, "--task", threadId, "--timeout", "30")).status).toBe("settled");
    expect(backupPrompts()).toHaveLength(1);
    expect(sparePrompts()).toHaveLength(1);
    const { messages } = await api("GET", `/api/threads/${threadId}/messages?limit=100`);
    expect(messages.filter((message: any) => message.role === "user" && message.text === text)).toHaveLength(1);
    expect(messages.find((message: any) => message.role === "user" && message.text === text)?.requestPending).toBe(false);
    expect(messages.some((message: any) => message.kind === "access" || message.tool?.ok === false || message.tool?.name?.startsWith("recovery:"))).toBe(false);
    expect(messages.findLast((message: any) => message.role === "bot" && message.kind === "text"))
      .toMatchObject({ text: "hello from fake claude", turnSucceeded: true });
    const after = (await api("GET", "/api/bots")).bots.find((entry: any) => entry.id === bot.id);
    expect(after.modelSelection).toEqual(backup);
    expect(after.tasks.find((task: any) => task.threadId === threadId)).toMatchObject({ modelSelection: backup, busy: false });
  });
}, 90_000);

it.each(["workspace", "bot"])("shows only the reconnect line and skips %s automatic recovery from another provider when personal sign-in accounts are exhausted", async scope => {
  await withRecoveryFixture({ backupFails: true, spareAccount: "refuses", codexBackup: true }, async ({ awaitFailedTurn, api, control, backupPrompts, sparePrompts, codexTurns }) => {
    const otherProvider = { instanceId: "codex", model: "gpt-fake-default" };
    await codexModelsListed(api);
    await api("PUT", "/api/config", { automaticRecovery: { enabled: scope === "workspace", backup: otherProvider } });
    const { bot } = await control("new-bot", "--name", "Account exhaustion");
    const threadId = bot.activeTaskId;
    await api("PATCH", `/api/bots/${bot.id}/tasks/${threadId}`, { modelSelection: backup, updateBotDefault: true, approvalMode: "ask" });
    if (scope === "bot") {
      await api("PATCH", `/api/bots/${bot.id}/runtime-settings`, { automaticRecovery: { enabled: true, backup: otherProvider } });
      await api("PATCH", `/api/bots/${bot.id}`, { fallback: [{ ...backup, model: "claude-opus-5" }, otherProvider] });
    }
    await control("send", "--bot", bot.id, "--task", threadId, "--text", "EXHAUST_SIGN_IN_7A");
    expect((await control("wait", "--bot", bot.id, "--task", threadId, "--timeout", "30")).status).toBe("failed");
    expect(backupPrompts()).toHaveLength(1);
    expect(sparePrompts()).toHaveLength(1);
    expect(codexTurns()).toHaveLength(0);
    const { messages } = await api("GET", `/api/threads/${threadId}/messages?limit=100`);
    expectReconnectLine(messages);
    expect(messages.some((message: any) => message.kind === "text" && message.role === "bot" && message.turnSucceeded === true)).toBe(false);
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
    // One refusing account and recovery off: the waiter reads the reconnect line, and this handle keeps it.
    const failure = { status: "failed", finished: true, reply: "", error: "Reconnect your account to continue.", reason: "signed_out" };
    await expect.poll(wait, { timeout: hostTimeout(20_000), interval: 250 }).toMatchObject(failure);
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

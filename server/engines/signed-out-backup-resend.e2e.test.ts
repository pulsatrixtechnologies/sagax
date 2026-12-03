import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, it } from "vitest";

import { openSse } from "../testing/sse.ts";
import { launchVerificationServer } from "../../scripts/control-omb.ts";

const BACKUP = { instanceId: "codex", model: "gpt-fake-default" };
const REFUSAL = 'API Error: 403 {"type":"error","error":{"type":"permission_error","message":"OAuth authentication is currently not allowed for this organization."},"request_id":"req_fixture_403"}';

async function fixture() {
  const server = await launchVerificationServer(process.env, undefined, undefined, undefined, undefined, undefined, ["codex"]);
  const { url, dataDir } = server.info;
  const api = async (method: string, path: string, body?: unknown, status = 200) => {
    const response = await fetch(`${url}${path}`, {
      method, headers: { "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(10_000),
    });
    const result = await response.json() as any;
    expect(response.status, `${method} ${path}: ${JSON.stringify(result)}`).toBe(status);
    return result;
  };
  const prompts = join(dataDir, "claude-prompts.jsonl");
  const wrapper = join(dataDir, "refusing-claude.mjs");
  writeFileSync(wrapper, [
    "#!/usr/bin/env node",
    // every turn the account's plan refuses, as Claude Code 2.1 relays an HTTP 403
    'process.env.FAKE_CLAUDE_MODE = "api-error";',
    `process.env.FAKE_CLAUDE_API_ERROR = ${JSON.stringify(REFUSAL)};`,
    'process.env.FAKE_CLAUDE_API_ERROR_STATUS = "403";',
    `process.env.FAKE_CLAUDE_PROMPTS = ${JSON.stringify(prompts)};`,
    'process.stdin.on("end", () => process.exit(0));',
    `await import(${JSON.stringify(pathToFileURL(fileURLToPath(new URL("../testing/fake-claude-cli.ts", import.meta.url))).href)});`,
  ].join("\n"), { mode: 0o700 });
  await api("PATCH", "/api/instances/claude", { cli: wrapper });
  // The fake Codex lists its models once the server is up; a backup is only accepted once its model is offered.
  await expect.poll(async () => {
    const { instances } = await api("GET", "/api/instances");
    return instances.find((instance: any) => instance.instanceId === "codex")?.models?.options?.some((option: any) => option.id === BACKUP.model);
  }, { timeout: 20_000 }).toBe(true);
  const bot = (await api("POST", "/api/bots", { name: "Quasar" }, 201)).bot;
  const thread = bot.threadId as string;
  const messages = async () => (await api("GET", `/api/threads/${thread}/messages?limit=200`)).messages as any[];
  const claudePrompts = () => (existsSync(prompts) ? readFileSync(prompts, "utf8").trim().split("\n").filter(Boolean) : []);
  return { server, api, bot, thread, messages, claudePrompts };
}

it("shows one reconnect line and sends a completion notice when only another provider is available", async () => {
  const t = await fixture();
  const stream = await openSse(`${t.server.info.url}/api/events`);
  try {
    expect(t.bot.modelSelection.instanceId).toBe("claude");
    const own = { ...t.bot.modelSelection };
    await t.api("PATCH", `/api/bots/${t.bot.id}/runtime-settings`, { automaticRecovery: { enabled: true, backup: BACKUP } });
    await t.api("POST", `/api/bots/${t.bot.id}/messages`, { threadId: t.thread, text: "what is on my calendar today" }, 202);

    await expect.poll(async () => (await t.messages()).filter((m) => m.tool?.limitFailover?.cause === "signed_out").length,
      { timeout: 30_000 }).toBe(1);
    const notice = await stream.until((frame) => frame.kind === "notify" && frame.notification?.kind === "done" &&
      frame.notification?.threadId === t.thread, 5_000);
    expect(notice.notification.body).toBe("Reconnecte ton compte pour continuer.");
    expect(notice.notification.notify).not.toBe(false);
    const all = await t.messages();
    expect(all.filter((m) => m.role === "user" && m.text === "what is on my calendar today")).toHaveLength(1);
    expect(t.claudePrompts().filter((line) => line.includes("what is on my calendar today"))).toHaveLength(1);
    expect(all.filter((m) => m.tool?.ok === false).map((m) => m.tool.name))
      .toEqual(["error: Reconnect your account to continue."]);
    expect(all.some((m) => m.kind === "access" || m.text?.includes("fake codex"))).toBe(false);
    const task = (await t.api("GET", "/api/bots")).bots.find((entry: any) => entry.id === t.bot.id);
    expect(task.modelSelection).toMatchObject({ instanceId: own.instanceId, model: own.model });
  } finally {
    stream.close();
    await t.server.close();
  }
}, 120_000);

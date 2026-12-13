import { join } from "node:path";
import { readFileSync, rmSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { expect, it, onTestFinished } from "vitest";
import { launchVerificationServer, runControlOmb } from "../scripts/control-omb.ts";
import type { WireBot } from "../shared/wire.ts";
import { DEV_PODS_PROMPT } from "./dev-pods-prompt.ts";

it("tells the bot about the coding view only on a send from a device where it is on", async () => {
  // D-20261210-015: per-turn sections now travel in messages. A later
  // continuation can overwrite the fake engine's last dump.
  const prompts = join(tmpdir(), `turns-${randomUUID()}.jsonl`);
  onTestFinished(() => rmSync(prompts, { force: true }));
  const fixture = await launchVerificationServer({ ...process.env, FAKE_CLAUDE_PROMPTS: prompts });
  const control = (...args: string[]) => runControlOmb([...args, "--url", fixture.info.url]);
  const api = async <T>(path: string, method = "GET", body?: unknown, status?: number): Promise<T> => {
    const response = await fetch(fixture.info.url + path, {
      method, headers: { "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (status !== undefined) expect(response.status).toBe(status);
    return response.json() as Promise<T>;
  };
  let offset = 0;
  const sent = () => {
    const log = readFileSync(prompts, "utf8");
    const current = log.slice(offset);
    offset = log.length;
    return current.split("\n").filter(Boolean).map((line) => {
      const { message } = JSON.parse(line) as { message: { content: string } };
      return message.content;
    }).join("\n");
  };
  const send = async (bot: WireBot, text: string, extra: Record<string, unknown> = {}) => {
    await api(`/api/bots/${bot.id}/messages`, "POST", { text, threadId: bot.threadId, ...extra });
    expect(await control("wait", "--bot", bot.id, "--task", bot.threadId, "--timeout", "30")).toMatchObject({ status: "settled" });
  };
  try {
    const { bot } = await api<{ bot: WireBot }>("/api/bots", "POST", { name: "Coding view fixture" }, 201);
    await send(bot, "Turn on coding mode.", { devPods: "on" });
    expect(sent()).toContain(DEV_PODS_PROMPT);
    await send(bot, "Hello again.");
    const omitted = sent();
    expect(omitted).toContain('The earlier "dev-pods" context section no longer applies.');
    expect(omitted).not.toContain(DEV_PODS_PROMPT);
    await send(bot, "And now?", { devPods: "off" });
    const off = sent();
    expect(off).toContain("And now?");
    expect(off).not.toContain(DEV_PODS_PROMPT);
  } finally {
    await fixture.close();
  }
}, 90_000);

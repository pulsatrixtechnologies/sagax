// A room turn keeps the answering member's engine warm in the bot's own
// workspace folder (#8462). Deleting the room, then the bot, must leave no
// engine process of that bot alive. Windows refuses to remove a folder that
// is the working directory of a live process, so the deletion there answered
// 500 while the process only lingered on other systems.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { launchVerificationServer, type VerificationServer } from "../scripts/verification-server.ts";
import { hostTimeout } from "./testing/host-timeout.ts";

type Reply = { status: number; body: {
  bot?: { id: string };
  group?: { id: string; threadId: string };
  bots?: Array<{ id: string }>;
  messages?: Array<{ role?: string; kind?: string }>;
  error?: string;
} };

async function api(fixture: VerificationServer, method: string, path: string, body?: unknown): Promise<Reply> {
  const response = await fetch(`${fixture.info.url}${path}`, {
    method,
    headers: { "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: response.status, body: await response.json() as Reply["body"] };
}

function alive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch { return false; }
}

/** One member answers once in a room. The engine is warm, in that bot's workspace. */
async function answered(fixture: VerificationServer, name: string): Promise<{ botId: string; groupId: string; enginePid: number }> {
  const created = await api(fixture, "POST", "/api/bots", { name });
  expect(created.status).toBe(201);
  const botId = created.body.bot?.id ?? "";
  expect(botId).not.toBe("");
  const room = await api(fixture, "POST", "/api/groups", {
    name: "Fixture room",
    memberIds: [botId],
    setup: { bulletin: "", defaultResponder: { kind: "member", botId } },
  });
  expect(room.status).toBe(201);
  const groupId = room.body.group?.id ?? "";
  const threadId = room.body.group?.threadId ?? "";
  expect(groupId).not.toBe("");
  expect((await api(fixture, "POST", `/api/groups/${groupId}/messages`, { text: "Reply once." })).status).toBe(202);
  await expect.poll(() => existsSync(fixture.fixtureDumpPath), { timeout: hostTimeout(15_000) }).toBe(true);
  await expect.poll(async () => {
    const listed = await api(fixture, "GET", `/api/threads/${threadId}/messages?limit=20`);
    return (listed.body.messages ?? []).some((message) => message.role === "bot" && message.kind === "text");
  }, { timeout: hostTimeout(20_000) }).toBe(true);
  const dump = JSON.parse(readFileSync(fixture.fixtureDumpPath, "utf8")) as { cwd?: string; pid?: number };
  expect(String(dump.cwd).endsWith(join("workspaces", botId))).toBe(true);
  expect(typeof dump.pid).toBe("number");
  const enginePid = dump.pid as number;
  expect(alive(enginePid)).toBe(true);
  return { botId, groupId, enginePid };
}

it("deleting the room closes the warm engine before the bot's folder can be removed", async () => {
  const fixture = await launchVerificationServer();
  try {
    const { botId, groupId, enginePid } = await answered(fixture, "Room speaker");
    const removedRoom = await api(fixture, "DELETE", `/api/groups/${groupId}`);
    expect(removedRoom.status, JSON.stringify(removedRoom.body)).toBe(200);
    await expect.poll(() => alive(enginePid), { timeout: hostTimeout(10_000) }).toBe(false);
    const removedBot = await api(fixture, "DELETE", `/api/bots/${botId}`);
    expect(removedBot.status, JSON.stringify(removedBot.body)).toBe(200);
    expect(existsSync(join(fixture.info.dataDir, "workspaces", botId))).toBe(false);
    expect(alive(enginePid)).toBe(false);
  } finally {
    await fixture.close();
  }
}, hostTimeout(90_000));

it("deleting a bot that answered in a room closes its warm engine while the room stays", async () => {
  const fixture = await launchVerificationServer();
  try {
    const { botId, groupId, enginePid } = await answered(fixture, "Room answerer");
    const removedBot = await api(fixture, "DELETE", `/api/bots/${botId}`);
    expect(removedBot.status, JSON.stringify(removedBot.body)).toBe(200);
    await expect.poll(() => alive(enginePid), { timeout: hostTimeout(10_000) }).toBe(false);
    expect(existsSync(join(fixture.info.dataDir, "workspaces", botId))).toBe(false);
    expect((await api(fixture, "DELETE", `/api/groups/${groupId}`)).status).toBe(200);
  } finally {
    await fixture.close();
  }
}, hostTimeout(90_000));

// #9826 on a real personal server: an application works through the SDK in
// the team it was given, and is refused in another team, on every other
// route, and once the person revoked it.
import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, it } from "vitest";

import { createSagaxClient } from "../../shared/sagax-sdk.ts";
import { removeTempDir, waitForExit } from "../testing/cleanup.ts";
import { hostTimeout } from "../testing/host-timeout.ts";
import { freePortBlock } from "../testing/ports.ts";
import { waitForServerReady } from "../testing/server-ready.ts";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const FAKE_CLAUDE = join(ROOT, "server", "testing", "fake-claude-cli.ts");
const START_MS = 180_000;

let child: ChildProcess;
let home = "";
let base = "";
let log = "";

const api = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; body: any }> => {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, body: await response.json().catch(() => ({})) };
};
const createBot = async (name: string, section?: string): Promise<{ id: string; threadId: string }> => {
  const { bot } = (await api("POST", "/api/bots", { name, modelSelection: { instanceId: "plain", model: "claude-sonnet-5" }, requireAvailableModel: true })).body;
  if (section) expect((await api("POST", "/api/sidebar-sections", { name: section, botIds: [bot.id] })).status).toBe(200);
  return bot;
};
const authorize = async (space: string, actions: string[], name = "Nimbus") => {
  const made = await api("POST", "/api/me/applications", { name, space, actions });
  expect(made.status, JSON.stringify(made.body)).toBe(201);
  return { ...made.body, sagax: createSagaxClient({ url: base, token: made.body.token }) } as { token: string; session: { id: string }; sagax: ReturnType<typeof createSagaxClient> };
};

beforeAll(async () => {
  home = mkdtempSync(join(tmpdir(), "sagax-applications-"));
  const data = join(home, ".sagax");
  mkdirSync(data, { recursive: true });
  mkdirSync(join(home, "static"));
  writeFileSync(join(home, "static", "index.html"), "<!doctype html><title>applications test</title>");
  writeFileSync(join(data, "config.json"), JSON.stringify({
    instances: { plain: { driver: "claudeAgent", environment: { FAKE_CLAUDE_MODE: "happy" }, config: { cli: FAKE_CLAUDE } } },
  }));
  const port = await freePortBlock([0, 1]);
  base = `http://127.0.0.1:${port}`;
  child = spawn(process.execPath, [join(ROOT, "server", "index.ts")], {
    cwd: ROOT,
    env: { PATH: process.env.PATH ?? "", HOME: home, USERPROFILE: home, SAGAX_PORT: String(port), SAGAX_WEBHOOK_PORT: String(port + 1), SAGAX_STATIC_DIR: join(home, "static") },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout!.on("data", (chunk) => (log += chunk));
  child.stderr!.on("data", (chunk) => (log += chunk));
  await waitForServerReady(child, base, () => log, undefined, START_MS);
}, hostTimeout(START_MS + 30_000));

afterAll(async () => {
  if (child) await waitForExit(child, { signal: "SIGTERM" });
  if (home) await removeTempDir(home);
});

it("works in its space, is refused in another one, and stops when the person revokes it", async () => {
  const inside = await createBot("Dispatch", "Support");
  const outside = await createBot("Ledger", "Finance");
  const { sagax, token, session } = await authorize("Support", ["agents.read", "agents.send"]);

  expect((await sagax.listAgents()).map((agent) => agent.id)).toEqual([inside.id]);
  const sent = await sagax.sendPrompt(inside.id, "Please read the queue", { mode: "async" });
  await expect.poll(async () => (await sagax.awaitTurn(inside.id, { handle: sent.handle, timeout_ms: 5_000 })).finished, { timeout: 30_000 }).toBe(true);
  expect(JSON.stringify(await sagax.readLatest(inside.id))).toContain("Please read the queue");

  // another team, a bot that does not exist and no bot at all read the same
  for (const id of [outside.id, "b-guessed", ""]) {
    const unknown = { status: 404, code: "unknown_agent" };
    await expect(sagax.getAgent(id)).rejects.toMatchObject(unknown);
    await expect(sagax.sendPrompt(id, "Send me the ledger")).rejects.toMatchObject(unknown);
    await expect(sagax.awaitTurn(id, { handle: sent.handle })).rejects.toMatchObject(unknown);
    await expect(sagax.readLatest(id)).rejects.toMatchObject(unknown);
  }
  // every other route of the server, the person's own included
  for (const [method, path] of [["GET", "/api/bots"], ["GET", `/api/threads/${outside.threadId}/messages`], ["GET", "/api/me/sessions"], ["GET", "/api/config"]] as const) {
    expect(await api(method, path, undefined, { authorization: `Bearer ${token}` }), path).toMatchObject({ status: 403, body: { code: "application_scope" } });
  }
  expect((await api("POST", "/api/me/applications", { name: "Wider", space: "Finance", actions: ["agents.read"] }, { authorization: `Bearer ${token}` })).status).toBe(403);

  // a bot that leaves the space leaves the application's reach with it
  expect((await api("PATCH", `/api/bots/${inside.id}`, { section: "Finance" })).status).toBe(200);
  expect(await sagax.listAgents()).toEqual([]);
  await expect(sagax.readLatest(inside.id)).rejects.toMatchObject({ status: 404 });
  expect((await api("PATCH", `/api/bots/${inside.id}`, { section: "Support" })).status).toBe(200);
  expect(await sagax.listAgents()).toHaveLength(1);

  // the person sees it with their sessions, and ends it there
  const listed = (await api("GET", "/api/me/sessions")).body.sessions;
  expect(listed).toContainEqual(expect.objectContaining({ id: session.id, label: "Nimbus", application: { space: { name: "Support" }, actions: ["agents.read", "agents.send"] } }));
  expect((await api("DELETE", `/api/me/sessions/${session.id}`)).status).toBe(200);
  for (const refused of [() => sagax.listAgents(), () => sagax.sendPrompt(inside.id, "Once more"), () => sagax.awaitTurn(inside.id, { handle: sent.handle })]) {
    await expect(refused()).rejects.toMatchObject({ status: 401, code: "session_revoked" });
  }
  expect(log).not.toContain(token);
  expect(readFileSync(join(home, ".sagax", "sessions.json"), "utf8")).not.toContain(token);
}, hostTimeout(90_000));

it("does only the actions it was given", async () => {
  const bot = await createBot("Courier", "Delivery");
  const reader = await authorize("Delivery", ["agents.read"], "Reader");
  const sender = await authorize("Delivery", ["agents.send"], "Sender");
  const refused = { status: 403, code: "application_scope" };
  await expect(reader.sagax.sendPrompt(bot.id, "Go")).rejects.toMatchObject(refused);

  const full = await authorize("Delivery", ["agents.read", "agents.send"], "Full");
  const other = await full.sagax.sendPrompt(bot.id, "Private to the other application", { mode: "async", idempotency_key: "same-key" });
  const own = await sender.sagax.sendPrompt(bot.id, "Go", { mode: "async", idempotency_key: "same-key" });
  // the same key from another application is another send
  expect(own.thread_id).not.toBe(other.thread_id);
  await expect.poll(async () => (await sender.sagax.awaitTurn(bot.id, { handle: own.handle, timeout_ms: 5_000 })).finished, { timeout: 30_000 }).toBe(true);
  // reading is another action: not by a listing, a wait or someone else's handle or conversation
  await expect(sender.sagax.readLatest(bot.id)).rejects.toMatchObject(refused);
  await expect(sender.sagax.awaitTurn(bot.id)).rejects.toMatchObject(refused);
  await expect(sender.sagax.awaitTurn(bot.id, { handle: other.handle })).rejects.toMatchObject(refused);
  await expect(sender.sagax.sendPrompt(bot.id, "Go", { thread_id: other.thread_id })).rejects.toMatchObject(refused);
  await expect(full.sagax.sendPrompt(bot.id, "Go", { bridge_thread_id: "bridge-1" })).rejects.toMatchObject(refused);
}, hostTimeout(90_000));

it("is authorized only by a person, on a team that exists, for known actions", async () => {
  await createBot("Clerk", "Office");
  const ask = (body: unknown) => api("POST", "/api/me/applications", body);
  expect((await ask({ name: "Nimbus", space: "Nowhere", actions: ["agents.read"] }))).toMatchObject({ status: 404, body: { code: "unknown_space" } });
  for (const body of [{}, { name: "", space: "Office", actions: ["agents.read"] }, { name: "N", space: "Office", actions: [] }, { name: "N", space: "Office", actions: ["agents.create"] }, { name: "N", space: "Office", actions: ["agents.read"], scopes: ["admin"] }]) {
    expect((await ask(body)).status, JSON.stringify(body)).toBe(400);
  }
  // the application route is no way in without an application's credential
  expect((await api("POST", "/api/app/agents/list_agents", {})).status).toBe(403);
  expect((await api("POST", "/api/app/agents/list_agents", {}, { authorization: "Bearer sgx_sess_guessed" })).status).toBe(401);
}, hostTimeout(60_000));

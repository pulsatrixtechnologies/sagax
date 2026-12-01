// sagax #6019, end to end with the real pieces: a real organization server, the
// real desktop worker loop (electron/machine-worker.mjs) checking in with an
// engine published by a fake computer, a bot whose host is that computer, and
// one message.
//
//   MH-1  a 1:1 message is taken by the computer and answered there
//   MH-2  a room message reaches the same computer too
//   MH-3  a computer that never takes the turn says so in the conversation, by
//         name, and once it is gone the next message says that instead
import { createServer } from "node:http";
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createMachineWorker } from "../electron/machine-worker.mjs";
import { removeTempDir, waitForExit } from "./testing/cleanup.ts";
import { startFakeOidcProvider, type FakeOidcProvider, type FakeOidcUser } from "./testing/fake-oidc-provider.ts";
import { freePortBlock } from "./testing/ports.ts";

const SERVER_DIR = fileURLToPath(new URL(".", import.meta.url));
const FAKE_CLAUDE = join(SERVER_DIR, "testing", "fake-claude-cli.ts");
const posixOnly = describe.skipIf(process.platform === "win32");
const ADMIN: FakeOidcUser = { sub: "01J9MHADMIN00000000000AA", name: "Ada", preferred_username: "ada", role: "admin", teams: [] };
const OWNER: FakeOidcUser = { sub: "01J9MHOWNER00000000000OO", name: "Gil", preferred_username: "gil", role: "employee", teams: [] };
const MODEL = { instanceId: "pi", model: "qwen-local" };

let BASE = "";
let child: ReturnType<typeof import("node:child_process").spawn>;
let home = "";
let log = "";
let idp: FakeOidcProvider;
let computer: { close(): void; prompts: string[]; setEngines(list: unknown[]): void; offline(): void };
let worker: ReturnType<typeof createMachineWorker>;
let cookie = "";

const api = async (method: string, path: string, body?: unknown): Promise<{ status: number; body: any }> => {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), cookie },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let parsed: any = {};
  try { parsed = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, body: parsed };
};
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor<T>(read: () => Promise<T | null | undefined | false>, ms = 30_000, what = "it"): Promise<T> {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = await read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}. server log:\n${log.slice(-3000)}`);
    await sleep(200);
  }
}

const linesIn = async (threadId: string) => (((await api("GET", `/api/threads/${threadId}/messages`)).body.messages ?? []) as Array<Record<string, any>>);
const botReplies = async (threadId: string) => (await linesIn(threadId)).filter((row) => row.role === "bot" && row.kind === "text").map((row) => String(row.text ?? ""));
const activityLines = async (threadId: string) => (await linesIn(threadId))
  .filter((row) => row.kind === "activity")
  .map((row) => String(row.tool?.name ?? ""));

async function signIn(user: FakeOidcUser): Promise<string> {
  idp.user = { ...user };
  const start = await fetch(`${BASE}/auth/oidc/start`, { redirect: "manual" });
  const binding = (start.headers.getSetCookie().find((entry) => entry.includes("_oidc=")) ?? "").split(";")[0]!;
  const authorize = await fetch(start.headers.get("location")!, { redirect: "manual" });
  const callback = await fetch(authorize.headers.get("location")!, { redirect: "manual", headers: { cookie: binding } });
  const session = callback.headers.getSetCookie().find((entry) => entry.startsWith("omb_session_") && !entry.includes("_oidc="))!;
  return session.split(";")[0]!;
}

/** A bot of this person, set to run on a computer they registered. */
async function machineBot(name: string, deviceId: string) {
  const created = await api("POST", "/api/bots", { name });
  expect(created.status, created.body.error).toBe(201);
  const bot = created.body.bot as { id: string; threadId: string };
  const patched = await api("PATCH", `/api/bots/${bot.id}`, { host: { kind: "machine", deviceId, model: MODEL } });
  expect(patched.status, patched.body.error).toBe(200);
  expect(patched.body.bot.host).toMatchObject({ kind: "machine", deviceId });
  return bot;
}

posixOnly("a bot set to run on the person's computer", () => {
  beforeAll(async () => {
    chmodSync(FAKE_CLAUDE, 0o755);
    idp = await startFakeOidcProvider({ user: ADMIN });
    idp.directoryPeople = [
      { ...idp.personOf(ADMIN), sagax_server_engines: ["claude"] },
      { ...idp.personOf(OWNER), sagax_server_engines: ["claude"] },
    ];
    const port = await freePortBlock([0, 1]);
    BASE = `http://127.0.0.1:${port}`;
    home = mkdtempSync(join(tmpdir(), "omb-machine-host-"));
    const data = join(home, ".sagax");
    mkdirSync(data, { recursive: true });
    mkdirSync(join(home, "link"), { recursive: true, mode: 0o750 });
    writeFileSync(join(home, "link", "pulsabot.json"), JSON.stringify({
      version: 1, issuer: idp.issuer, client_id: "pulsa-bot", server_id: idp.serverId, origin: BASE, link_token: idp.linkToken,
    }), { mode: 0o640 });
    writeFileSync(join(data, "config.json"), JSON.stringify({
      instances: { claude: { driver: "claudeAgent", access: "api", config: { cli: FAKE_CLAUDE, requireApiKey: true, fullAuto: true } } },
    }));
    const { spawn } = await import("node:child_process");
    child = spawn(process.execPath, ["--experimental-strip-types", join(SERVER_DIR, "index.ts")], {
      cwd: join(SERVER_DIR, ".."),
      env: {
        PATH: process.env.PATH ?? "",
        HOME: home, USERPROFILE: home, SAGAX_PORT: String(port), SAGAX_WEBHOOK_PORT: String(port + 1),
        SAGAX_LOCAL_VM_TEST_NAMESPACE: process.env.SAGAX_LOCAL_VM_TEST_NAMESPACE ?? "",
        SAGAX_IDENTITY: "perspicax",
        SAGAX_PERSPICAX_ISSUER: idp.issuer,
        SAGAX_PUBLIC_URL: BASE,
        SAGAX_PERSPICAX_LINK_FILE: join(home, "link", "pulsabot.json"),
        SAGAX_PERSPICAX_DIRECTORY_SECONDS: "3600",
        SAGAX_ANTHROPIC_API_KEY: "sk-ant-test-org-key-000000",
        SAGAX_ORG_NAME: "Acme",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout!.on("data", (chunk) => { log += chunk; });
    child.stderr!.on("data", (chunk) => { log += chunk; });
    await waitFor(async () => {
      if (child.exitCode !== null) throw new Error(`server exited during boot:\n${log}`);
      try { return (await fetch(`${BASE}/api/health`)).ok; } catch { return false; }
    }, 60_000, "the organization server to boot");

    cookie = await signIn(OWNER);

    // The person's own computer: the Sagax server it serves locally (its
    // engines, and the engine a machine turn runs on).
    const prompts: string[] = [];
    let engines: unknown[] = [{ instanceId: MODEL.instanceId, displayName: "pi", snapshot: { state: "available" }, models: { options: [{ id: MODEL.model, label: "Qwen local" }] } }];
    let answering = true;
    const local = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => { body += chunk; });
      req.on("end", () => {
        if (req.url === "/api/instances") {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ instances: engines }));
          return;
        }
        if (req.url === "/api/machine-runs") {
          if (!answering) { res.writeHead(503, { "content-type": "application/json" }); res.end(JSON.stringify({ error: "no engine is answering here" })); return; }
          prompts.push(String(JSON.parse(body).prompt ?? ""));
          res.writeHead(200, { "content-type": "text/event-stream" });
          res.write(`data: ${JSON.stringify({ kind: "progress", text: "thinking on the computer", runId: "run-1" })}\n\n`);
          res.end(`data: ${JSON.stringify({ kind: "reply", text: "answered by the computer", runId: "run-1" })}\n\n`);
          return;
        }
        res.writeHead(404, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "not found" }));
      });
    });
    await new Promise<void>((resolve) => local.listen(0, "127.0.0.1", resolve));
    const localOrigin = `http://127.0.0.1:${(local.address() as { port: number }).port}`;
    computer = {
      prompts,
      close: () => local.close(),
      setEngines: (list) => { engines = list; },
      offline: () => { answering = false; },
    };

    // The real desktop worker loop, signed in to the organization.
    worker = createMachineWorker({
      origins: () => [BASE],
      localOrigin: () => localOrigin,
      identity: () => ({ deviceId: "demo-mac", name: "Gil's Mac" }),
      fetchOrg: (url, init = {}) => {
        // The worker signs nothing itself: this computer is signed in, like the app.
        const headers = new Headers(init.headers);
        headers.set("cookie", cookie);
        return fetch(url, { ...init, headers });
      },
      fetchLocal: (url, init) => fetch(url, init),
      waitMs: 2_000,
    });
    worker.start();
    await waitFor(async () => {
      const list = (await api("GET", "/api/workers")).body.workers as Array<Record<string, any>> | undefined;
      return list?.some((entry) => entry.deviceId === "demo-mac" && entry.online === true) ?? false;
    }, 30_000, "the computer to register");
  }, 120_000);

  afterAll(async () => {
    try { worker?.stop(); } catch { /* stopping twice is fine */ }
    computer?.close();
    child?.kill("SIGTERM");
    if (child) await waitForExit(child);
    await idp?.close();
    if (home) removeTempDir(home);
  });

  it("MH-1: answers a 1:1 message on that computer", async () => {
    const bot = await machineBot("Desk Bot", "demo-mac");
    const sent = await api("POST", `/api/bots/${bot.id}/messages`, { text: "what is on my screen" });
    expect([200, 202], sent.body.error).toContain(sent.status);
    const answers = await waitFor(async () => {
      const replies = await botReplies(bot.threadId);
      return replies.includes("answered by the computer") ? replies : null;
    }, 40_000, "the computer's answer");
    expect(answers).toContain("answered by the computer");
    await waitFor(async () => computer.prompts.includes("what is on my screen"), 10_000, "the computer to get the words");
    // nothing in the conversation says it failed
    expect((await activityLines(bot.threadId)).join("\n")).not.toMatch(/could not|did not|is off/);
  }, 90_000);

  it("MH-2: answers a room message on that computer too", async () => {
    const bot = await machineBot("Room Bot", "demo-mac");
    const room = await api("POST", "/api/groups", { name: "Gil and the computer", memberIds: [bot.id] });
    expect(room.status, room.body.error).toBe(201);
    const threadId = room.body.group.threadId as string;
    const sent = await api("POST", `/api/groups/${room.body.group.id}/messages`, { text: "what is on my screen in here" });
    expect([200, 202], sent.body.error).toContain(sent.status);
    await waitFor(async () => (await botReplies(threadId)).includes("answered by the computer"), 40_000, "the room answer from the computer");
    await waitFor(async () => computer.prompts.includes("what is on my screen in here"), 10_000, "the room words to reach the computer");
  }, 90_000);

  // A computer that checked in and then never pulled: the person must hear
  // about it, by name, instead of watching a conversation that says nothing.
  // The two lines come from the server's own 15 s sweep and its offline timer,
  // so this one waits on real minutes.
  it("MH-3: says so when the computer never takes the turn, and once it is gone", async () => {
    const quiet = await api("POST", "/api/workers", { deviceId: "quiet-mac", name: "Quiet Desk", engines: [{ instanceId: MODEL.instanceId, label: "pi", models: [{ id: MODEL.model, label: "Qwen local" }] }] });
    expect(quiet.status, quiet.body.error).toBe(200);
    const bot = await machineBot("Quiet Bot", "quiet-mac");
    const first = await api("POST", `/api/bots/${bot.id}/messages`, { text: "still there" });
    expect([200, 202], first.body.error).toContain(first.status);
    // the line that says the wait, with the computer's name, is the point of the fix
    const waiting = await waitFor(async () => {
      const noted = (await activityLines(bot.threadId)).filter((line) => line.includes("Quiet Desk"));
      return noted.length ? noted : null;
    }, 90_000, "the conversation to say the computer did not answer");
    expect(waiting.join("\n")).toMatch(/organization server/);
    expect(waiting.join("\n"), "the line never carries the message's words").not.toMatch(/still there/);
    // the same wait is not repeated at every sweep
    await sleep(16_000);
    const repeated = (await activityLines(bot.threadId)).filter((line) => line.includes("Quiet Desk"));
    expect(repeated, "one line says the wait, the sweeps do not repeat it").toHaveLength(1);

    // Once the server stops seeing that computer, a conversation asking it
    // something says that instead. (A second message in the conversation
    // above joins the turn still waiting there: one wait, one line.)
    await waitFor(async () => {
      const list = (await api("GET", "/api/workers")).body.workers as Array<Record<string, any>> | undefined;
      return list?.some((entry) => entry.deviceId === "quiet-mac" && entry.online === false) ?? false;
    }, 120_000, "the quiet computer to read as offline");
    const later = await machineBot("Later Bot", "quiet-mac");
    const second = await api("POST", `/api/bots/${later.id}/messages`, { text: "one more" });
    expect([200, 202], second.body.error).toContain(second.status);
    const off = await waitFor(async () => {
      const noted = (await activityLines(later.threadId)).filter((line) => line.includes("Quiet Desk"));
      return noted.length ? noted : null;
    }, 30_000, "the offline line");
    expect(off.join("\n"), "the line says why, names the computer and gives the way out")
      .toMatch(/Quiet Desk is off.*organization server/);
  }, 300_000);

  // The bot's model is removed from the computer's published list: the
  // conversation must say so instead of staying on the person's message alone.
  it("MH-4: says so when the bot's model is not on that computer", async () => {
    const bot = await machineBot("Model Gap Bot", "demo-mac");
    computer.setEngines([{
      instanceId: "pi",
      displayName: "pi",
      snapshot: { state: "available" },
      models: { options: [{ id: "other-local", label: "Other local" }] },
    }]);
    // Republish so the organization sees the new list.
    await waitFor(async () => {
      const list = (await api("GET", "/api/workers")).body.workers as Array<Record<string, any>> | undefined;
      const worker = list?.find((entry) => entry.deviceId === "demo-mac");
      const models = worker?.engines?.flatMap((engine: any) => engine.models?.map((m: any) => m.id) ?? []) ?? [];
      return models.includes("other-local") && !models.includes(MODEL.model) ? true : null;
    }, 30_000, "the computer to publish the other model only");
    const sent = await api("POST", `/api/bots/${bot.id}/messages`, { text: "are you there" });
    expect([200, 202], sent.body.error).toContain(sent.status);
    const noted = await waitFor(async () => {
      const lines = await activityLines(bot.threadId);
      const hit = lines.filter((line) => /does not have|not on/i.test(line) || line.includes(MODEL.model));
      return hit.length ? hit : null;
    }, 60_000, "the conversation to say the model is not on that computer");
    expect(noted.join("\n")).toMatch(/organization server|not on/i);
    expect(noted.join("\n"), "never carries the person's words").not.toMatch(/are you there/);
    // Restore the model the other cases need.
    computer.setEngines([{
      instanceId: MODEL.instanceId,
      displayName: "pi",
      snapshot: { state: "available" },
      models: { options: [{ id: MODEL.model, label: "Qwen local" }] },
    }]);
    await waitFor(async () => {
      const list = (await api("GET", "/api/workers")).body.workers as Array<Record<string, any>> | undefined;
      const worker = list?.find((entry) => entry.deviceId === "demo-mac");
      const models = worker?.engines?.flatMap((engine: any) => engine.models?.map((m: any) => m.id) ?? []) ?? [];
      return models.includes(MODEL.model) ? true : null;
    }, 30_000, "the computer to publish the bot's model again");
  }, 120_000);
});

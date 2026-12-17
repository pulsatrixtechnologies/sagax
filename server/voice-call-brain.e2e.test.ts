// The call's brain through the real server (D-20261207-027): a bot on Auto
// that lives on the person's computer answers a spoken line with the
// person's own model server (a fake one on this machine, added as a model
// server the way Settings adds one), without the engine's turn and with no
// reasoning first (D-20261207-035); a line of code, or a script asked for
// (D-20261207-037), starts beside the call on the bot's usual model; a line
// that needs the person's data gets the local model's one sentence, then the
// usual model's answer (D-20261207-036); a model server that stops
// answering in time hands the line to the usual model (the fake Claude CLI),
// with no error in the conversation.
//
// #6841: on an organization server too (its members' engines, its
// organization key, a member signed in), and for a bot of a chosen model: its
// lines are answered by the local model, and with no local model reachable by
// its own fast model through the usual turn.
import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { launchVerificationServer } from "../scripts/control-omb.ts";
import { removeTempDir, stopGracefully, waitForExit } from "./testing/cleanup.ts";
import { startFakeLocalChat } from "./testing/fake-local-chat.ts";
import { startFakeOidcProvider, type FakeOidcUser } from "./testing/fake-oidc-provider.ts";
import { freePortBlock } from "./testing/ports.ts";

const CALL_ID = "call-0123456789";
const posixOnly = process.platform === "win32" ? describe.skip : describe;

it("answers call lines with the person's local model, code beside, a lookup and a late model on the usual one", async () => {
  const model = await startFakeLocalChat({
    model: "nimbus-mini",
    reply: (body) => (/calendar/.test(String(body.messages?.at(-1)?.content)) ? "[look] Let me look at your calendar. You're free all afternoon." : "Oh, sure. Monday is clear."),
  });
  const server = await launchVerificationServer();
  try {
    const { url, logPath } = server.info;
    const api = async (method: string, path: string, body?: unknown, status?: number) => {
      const response = await fetch(`${url}${path}`, {
        method, headers: { "content-type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(15_000),
      });
      const result = await response.json() as any;
      if (status !== undefined) expect(response.status, `${method} ${path}: ${JSON.stringify(result)}`).toBe(status);
      return result;
    };
    // the person's model server on this computer
    const added = await api("POST", "/api/instances/openai-compat-servers", { displayName: "Nimbus", url: model.url, key: "nimbus-local-key" });
    const serverId = String(added.instanceId ?? added.server?.instanceId ?? "");
    expect(serverId).not.toBe("");
    const bot = (await api("POST", "/api/bots", { name: "Quasar" }, 201)).bot;
    const thread = bot.threadId as string;
    const mine = (await api("GET", "/api/bots")).bots.find((entry: any) => entry.id === bot.id);
    await api("PATCH", `/api/bots/${bot.id}`, { modelSelection: { ...mine.modelSelection, auto: true } });
    // the server's model list is read in the background
    await expect.poll(() => model.listed(), { timeout: 20_000 }).toBeGreaterThan(0);
    // the list it read becomes the engine's own a moment after the answer
    await new Promise((resolve) => setTimeout(resolve, 250));
    await api("POST", `/api/bots/${bot.id}/voice/call`, { threadId: thread, callId: CALL_ID, state: "start" });
    const messages = async () => (await api("GET", `/api/threads/${thread}/messages?limit=200`)).messages as any[];
    const say = (index: number, text: string) => api("POST", `/api/bots/${bot.id}/messages`, {
      threadId: thread, text, sendId: `send-${index}-0000000000`, voiceCall: { callId: CALL_ID, utteranceId: `utt-000000${index}` },
    }, 202);

    // 1. a spoken line: the local model answers, the reply names it
    const first = await say(1, "is Monday free");
    expect(first.message).toMatchObject({ role: "user", text: "is Monday free" });
    const answerTo = async (id: string) => (await messages()).find((row) => row.role === "bot" && row.kind === "text" && row.requestMessageId === id);
    await expect.poll(async () => (await answerTo(first.message.id))?.text, { timeout: 10_000 }).toBe("Oh, sure. Monday is clear.");
    const reply = await answerTo(first.message.id);
    expect(reply).toMatchObject({ requestMessageId: first.message.id, turnRun: { instanceId: serverId, model: "nimbus-mini", effort: "none" } });
    expect(model.requests).toHaveLength(1);
    expect(model.requests[0]).toMatchObject({ reasoning_effort: "none" });
    expect(model.requests[0]!.messages!.at(-1)).toEqual({ role: "user", content: "is Monday free" });
    // the conversation read busy while it answered, and is free again (the call's page waits for that)
    await expect.poll(async () => (await api("GET", "/api/bots")).bots.find((entry: any) => entry.id === bot.id)?.busy, { timeout: 5_000 }).toBe(false);
    await expect.poll(async () => (await import("node:fs")).readFileSync(logPath, "utf8"), { timeout: 5_000 })
      .toMatch(/\[voice-latency\] utt=utt-0000001 received->dispatch \d+ms dispatch->engine \d+ms \(warm\)/);

    // 2. a line of code: beside the call, on the usual model
    const beside = await say(2, "can you fix the bug in the login page code");
    expect(beside.parallel?.threadId).toBeTruthy();
    expect(model.requests).toHaveLength(1);
    await expect.poll(async () => (await messages()).some((row) => row.parallelTask?.role === "card" && row.parallelTask?.besideCall === true), { timeout: 10_000 }).toBe(true);

    // 2b. a script asked for: beside the call too (D-20261207-037)
    const script = await say(4, "écris-moi un script qui sauvegarde mes documents");
    expect(script.parallel?.threadId).toBeTruthy();
    expect(model.requests).toHaveLength(1);

    // 2c. a line that needs the person's data: the local model's one sentence,
    // never what it made up after it, then the usual model's answer (D-20261207-036)
    const lookup = await say(5, "what's on my calendar this afternoon");
    const answersTo = async (id: string) => (await messages()).filter((row) => row.role === "bot" && row.kind === "text" && row.requestMessageId === id);
    await expect.poll(async () => (await answersTo(lookup.message.id)).length, { timeout: 30_000 }).toBe(2);
    const [looking, usual] = await answersTo(lookup.message.id);
    expect(looking).toMatchObject({ text: "Let me look at your calendar.", turnRun: { instanceId: serverId } });
    expect(usual.turnRun?.instanceId).not.toBe(serverId);
    expect((await messages()).some((row) => /free all afternoon|\[look\]/.test(String(row.text ?? "")))).toBe(false);
    expect(model.requests).toHaveLength(2);
    await expect.poll(async () => (await api("GET", "/api/bots")).bots.find((entry: any) => entry.id === bot.id)?.busy, { timeout: 10_000 }).toBe(false);

    // 3. the model server is late: the usual model takes the line, no error row
    model.options.firstPieceMs = 4_000;
    const late = await say(3, "and Tuesday");
    await expect.poll(async () => (await answerTo(late.message.id))?.turnRun?.instanceId, { timeout: 30_000 }).not.toBe(undefined);
    expect((await answerTo(late.message.id))?.turnRun?.instanceId).not.toBe(serverId);
    const rows = await messages();
    expect(rows.filter((row) => row.role === "user" && row.text === "and Tuesday")).toHaveLength(1);
    expect(rows.some((row) => row.kind === "activity" && /^error/i.test(String(row.tool?.name ?? "")))).toBe(false);
    expect((await import("node:fs")).readFileSync(logPath, "utf8")).toMatch(/\[call-brain\] \S+ utt=utt-0000003 no first word in 1200ms/);

    // A retry of an old change returns its receipt while the current
    // language survives both that retry and a refused send-id conflict.
    model.options.firstPieceMs = 0;
    await expect.poll(async () => (await api("GET", "/api/bots")).bots.find((entry: any) => entry.id === bot.id)?.busy, { timeout: 10_000 }).toBe(false);
    const french = await say(6, "Could you speak French?");
    expect(french.message.voiceCall.language).toBe("fr");
    const english = await say(7, "Switch to English.");
    expect(english.message.voiceCall.language).toBe("en");
    const send = (text: string, sendId: string, utteranceId: string, status: number) => api("POST", `/api/bots/${bot.id}/messages`, {
      threadId: thread, text, sendId, voiceCall: { callId: CALL_ID, utteranceId },
    }, status);
    const replay = await send("Could you speak French?", "send-retry-00000000", "utt-0000006", 202);
    expect(replay.message.id).toBe(french.message.id);
    await send("In French.", "send-7-0000000000", "utt-conflict", 409);
    const next = await say(8, "OK.");
    expect(next.message.voiceCall.language).toBe("en");
  } finally {
    await server.close();
    await model.close();
  }
}, 120_000);

// #6841: an organization server, a member signed in. A bot of a chosen model
// (its lines the call used to take with its own engine, a start while the
// person waits) gets its spoken lines answered by the model server the member
// added (theirs alone, so no other member's model, key or account): with the
// local model when it is reachable, with the bot's own fast model through the
// conversation's usual turn when it is not.
const ORG_ADMIN: FakeOidcUser = { sub: "01J9BBADMIN00000000000BB", name: "Ada", preferred_username: "ada", role: "admin", teams: [] };
const MEMBER: FakeOidcUser = { sub: "01J9BBMEMBER00000000MM", name: "Kim", preferred_username: "kim", role: "employee", teams: [] };
const SERVER_DIR = dirname(fileURLToPath(import.meta.url));

const cookiePair = (setCookie: string) => setCookie.split(";")[0]!;

/** An organization server of its own: the fake Perspicax, the organization's
 * key, the fake Claude CLI as the members' engine, and a member signed in.
 * The same fixture the first test above launches (launchVerificationServer),
 * with the organization's identity on it. */
async function startOrganization(): Promise<{ base: string; log: () => string; stop: () => Promise<void> }> {
  const idp = await startFakeOidcProvider({ user: ORG_ADMIN });
  idp.directoryPeople = [idp.personOf(ORG_ADMIN), idp.personOf(MEMBER)];
  const port = await freePortBlock([0, 1]);
  const base = `http://127.0.0.1:${port}`;
  const home = mkdtempSync(join(tmpdir(), "sagax-call-brain-org-"));
  const data = join(home, ".sagax");
  mkdirSync(data, { recursive: true });
  mkdirSync(join(home, "link"), { recursive: true, mode: 0o750 });
  writeFileSync(join(home, "link", "pulsabot.json"), JSON.stringify({
    version: 1, issuer: idp.issuer, client_id: "pulsa-bot", server_id: idp.serverId, origin: base, link_token: idp.linkToken,
  }), { mode: 0o640 });
  writeFileSync(join(data, "config.json"), JSON.stringify({
    instances: { claude: { driver: "claudeAgent", access: "api", config: { cli: join(SERVER_DIR, "testing", "fake-claude-cli.ts"), requireApiKey: true, fullAuto: true } } },
  }));
  let log = "";
  const child: ChildProcess = spawn(process.execPath, ["--experimental-strip-types", join(SERVER_DIR, "index.ts")], {
    cwd: dirname(SERVER_DIR),
    env: {
      PATH: process.env.PATH ?? "",
      HOME: home, USERPROFILE: home, SAGAX_PORT: String(port), SAGAX_WEBHOOK_PORT: String(port + 1),
      // Keep the fixture's two tiers available without a live account lookup.
      SAGAX_DISABLE_LIVE_MODEL_LISTS: "1",
      SAGAX_IDENTITY: "perspicax",
      SAGAX_PERSPICAX_ISSUER: idp.issuer,
      SAGAX_PUBLIC_URL: base,
      SAGAX_PERSPICAX_LINK_FILE: join(home, "link", "pulsabot.json"),
      SAGAX_PERSPICAX_DIRECTORY_SECONDS: "3600",
      SAGAX_ANTHROPIC_API_KEY: "sk-ant-test-org-key-000000",
      SAGAX_ORG_NAME: "Acme",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout!.on("data", (chunk) => { log += chunk; });
  child.stderr!.on("data", (chunk) => { log += chunk; });
  const deadline = Date.now() + 60_000;
  for (;;) {
    if (child.exitCode !== null) throw new Error(`server exited during boot:\n${log.slice(-3_000)}`);
    try { if ((await fetch(`${base}/api/health`)).ok) break; } catch { /* not up yet */ }
    if (Date.now() > deadline) throw new Error(`server never came up. stderr:\n${log.slice(-3_000)}`);
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  return {
    base,
    log: () => log,
    stop: async () => {
      await stopGracefully(child);
      await waitForExit(child);
      await idp.close();
      await removeTempDir(home);
    },
  };
}

/** Sign in on `base` (the directory signs in whoever the provider holds),
 * and the calls this suite makes as that person. */
async function memberOf(base: string) {
  const start = await fetch(`${base}/auth/oidc/start`, { redirect: "manual" });
  const binding = cookiePair(start.headers.getSetCookie().find((c) => c.includes("_oidc="))!);
  const authorize = await fetch(start.headers.get("location")!, { redirect: "manual" });
  const callback = await fetch(authorize.headers.get("location")!, { redirect: "manual", headers: { cookie: binding } });
  const session = callback.headers.getSetCookie().find((c) => c.startsWith("omb_session_") && !c.includes("_oidc="));
  expect(callback.headers.get("location")).toBe("/");
  const cookie = cookiePair(session!);
  return async (method: string, path: string, body?: unknown, status?: number) => {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: { "content-type": "application/json", cookie },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(20_000),
    });
    const result = await response.json() as any;
    if (status !== undefined) expect(response.status, `${method} ${path}: ${JSON.stringify(result)}`).toBe(status);
    return result;
  };
}

posixOnly("the call's brain on an organization server (#6841)", () => {
  let organization: Awaited<ReturnType<typeof startOrganization>> | undefined;
  let local: Awaited<ReturnType<typeof startFakeLocalChat>> | undefined;
  let serverId = "";

  // The outage case closes its endpoint. No other test may inherit it.
  beforeEach(async () => {
    organization = await startOrganization();
  }, 90_000);

  async function addLocal() {
    local = await startFakeLocalChat({ model: "nimbus-mini" });
    const api = await memberOf(organization!.base);
    // the member adds a model server: it is theirs alone
    const added = await api("POST", "/api/instances/openai-compat-servers", { displayName: "Nimbus", url: local.url, key: "nimbus-local-key" }, 201);
    serverId = String(added.instanceId ?? "");
    expect(serverId).not.toBe("");
    // Wait for the engine to publish the row, not just the HTTP request.
    await expect.poll(async () => {
      const instances = (await api("GET", "/api/instances")).instances;
      return instances.find((row: any) => row.instanceId === serverId)?.models.options.map((option: any) => option.id);
    }, { timeout: 20_000 }).toContain("nimbus-mini");
    local.options.reply = () => "Oh, sure. Monday is clear.";
  }

  afterEach(async () => {
    try {
      await local?.close();
    } finally {
      local = undefined;
      await organization?.stop();
      organization = undefined;
    }
  });

  /** A call of the member's on a bot of `selection`, and one spoken line. */
  async function line(name: string, selection: Record<string, unknown>, text: string) {
    const api = await memberOf(organization!.base);
    const bot = (await api("POST", "/api/bots", { name }, 201)).bot;
    const thread = bot.threadId as string;
    await api("PATCH", `/api/bots/${bot.id}`, { modelSelection: selection }, 200);
    const stored = ((await api("GET", "/api/bots?messages=0")).bots as any[]).find((entry) => entry.id === bot.id);
    expect(stored.modelSelection, name).toMatchObject(selection);
    const callId = `call-${bot.id.replace(/\W/g, "").slice(-10).padEnd(10, "0")}`.slice(0, 16);
    await api("POST", `/api/bots/${bot.id}/voice/call`, { threadId: thread, callId, state: "start" });
    const messages = async () => (await api("GET", `/api/threads/${thread}/messages?limit=200`)).messages as any[];
    const answerTo = async (id: string) => (await messages()).find((row) => row.role === "bot" && row.kind === "text" && row.requestMessageId === id);
    const utteranceId = `utt-${bot.id}-000001`;
    const receipt = await api("POST", `/api/bots/${bot.id}/messages`, { threadId: thread, text, sendId: `send-${bot.id}-1-00000000`, voiceCall: { callId, utteranceId } }, 202);
    expect(receipt.message).toMatchObject({ role: "user", text });
    return { receipt, utteranceId, messages, answer: async () => (await answerTo(receipt.message.id)) };
  }

  it("answers a member's call lines with the local model of their own server", async () => {
    await addLocal();
    // a bot of a chosen model on the member's server
    const chosen = await line("Quasar", { instanceId: serverId, model: "nimbus-mini" }, "is Monday free");
    await expect.poll(async () => (await chosen.answer())?.text, { timeout: 15_000 }).toBe("Oh, sure. Monday is clear.");
    expect(await chosen.answer()).toMatchObject({ turnRun: { instanceId: serverId, model: "nimbus-mini", effort: "none" } });
    expect(local!.requests.at(-1)).toMatchObject({ reasoning_effort: "none" });
    expect(organization!.log()).toContain(chosen.utteranceId);
  }, 120_000);

  it.each([false, true])("answers a bot of another engine on the local model (auto=%s)", async (auto) => {
    await addLocal();
    const other = await line("Lyra", { instanceId: "claude", model: "claude-opus-5-5", ...(auto ? { auto } : {}) }, "is Monday free");
    await expect.poll(async () => (await other.answer())?.text, { timeout: 15_000 }).toBe("Oh, sure. Monday is clear.");
    expect(await other.answer()).toMatchObject({ turnRun: { instanceId: serverId, model: "nimbus-mini" } });
  }, 120_000);

  it("starts code beside the call even when the bot is pinned to the speaking model", async () => {
    await addLocal();
    const code = await line("Vega", { instanceId: serverId, model: "nimbus-mini" }, "fix the bug in the login page code");
    expect(code.receipt.parallel?.threadId).toBeTruthy();
    expect((await code.messages()).some((row) => row.parallelTask?.besideCall)).toBe(true);
  }, 120_000);

  it("uses the offered fast tier for the actual reply when there is no local row", async () => {
    // A disconnected but still listed endpoint exercises a different hand-off.
    const api = await memberOf(organization!.base);
    const engine = (await api("GET", "/api/instances")).instances.find((row: any) => row.instanceId === "claude");
    expect(engine.models.options.map((option: any) => option.id)).toEqual(expect.arrayContaining(["claude-opus-5-5", "claude-haiku-4-5"]));
    const own = await line("Atlas", { instanceId: "claude", model: "claude-opus-5-5" }, "is Monday free");
    await expect.poll(async () => (await own.answer())?.turnRun, { timeout: 60_000 }).toBeTruthy();
    expect((await own.answer()).turnRun).toMatchObject({ instanceId: "claude", model: expect.stringMatching(/^claude-haiku-/) });
    expect((await own.messages()).filter((row) => row.role === "user")).toHaveLength(1);
  }, 120_000);

  it("hands a failed local request to the usual turn", async () => {
    await addLocal();
    // the member's model server stops answering: the line goes to the
    // conversation's usual turn on its fast tier (the fake CLI)
    await local!.close();
    local = undefined;
    const own = await line("Orion", { instanceId: "claude", model: "claude-opus-5-5" }, "is Monday free");
    // [M-20261216-004]: the refused connection is not the bot's words: the
    // call says its one short line, and the usual turn's answer is the reply
    // after it (the last bot text of the line, with its turnRun).
    const usual = async () => (await own.messages()).findLast((row) => row.role === "bot" && row.kind === "text"
      && row.requestMessageId === own.receipt.message.id && row.turnRun);
    await expect.poll(async () => (await usual())?.turnRun?.instanceId, { timeout: 60_000 }).toBeTruthy();
    const answer = await usual();
    // D-20261208-044 also covers an endpoint that disappeared after listing.
    expect(answer.turnRun).toMatchObject({ instanceId: "claude", model: expect.stringMatching(/^claude-haiku-/) });
    const rows = await own.messages();
    expect(rows.filter((row) => row.role === "user" && row.text === "is Monday free")).toHaveLength(1);
    const said = rows.filter((row) => row.role === "bot" && row.kind === "text" && !row.turnRun && row.requestMessageId === own.receipt.message.id);
    expect(said).toHaveLength(1);
    expect(said[0].text).toBe("My local model is not answering, so I am using my usual model.");
    expect(rows.some((row) => row.kind === "activity" && /^error/i.test(String(row.tool?.name ?? "")))).toBe(false);
    // the server's own log says the local model did not answer, and the line
    // went to normal admission
    const logged = organization!.log().split("\n").filter((line) => line.includes("[call-brain]") && line.includes(own.utteranceId));
    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatch(/the usual turn takes the line$/);
  }, 150_000);
});

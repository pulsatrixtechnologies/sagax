// A Live call, end to end: boots the real harness against the fake GPT-Live
// (server/testing/fake-openai-live.ts) and the fake claude CLI, starts a call
// the way a client does, and plays the voice's side of it over the sideband.
// What is pinned here is the wiring the unit tests cannot see: the route
// creates the session with the restricted data channel, the controller
// attaches, a delegation becomes a user message "via call" on the bot's
// thread, the bot's answer comes back as spoken commentary on that
// delegation, and hanging up (or losing the sideband) ends the call for
// every client — with one summary line in the log and no words in it, and
// one "call" row in the chat (none when the call never went live).
//
// POSIX-gated like the other CLI e2es (the fakes are shebang scripts).
import { spawn, type ChildProcess } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LIVE_COPY } from "../../shared/live-approval.ts";
import type { LiveCallState } from "../../shared/wire.ts";
import { removeTempDir, waitForExit } from "../testing/cleanup.ts";
import { startFakeOpenAiLive, type FakeOpenAiLive } from "../testing/fake-openai-live.ts";
import { freePortBlock } from "../testing/ports.ts";
import { openSse } from "../testing/sse.ts";

const SERVER_DIR = dirname(fileURLToPath(import.meta.url));
const FAKE_CLAUDE = join(SERVER_DIR, "..", "testing", "fake-claude-cli.ts");
const FAKE_ACP = join(SERVER_DIR, "..", "testing", "fake-acp-cli.ts");
const FAKE_CODEX = join(SERVER_DIR, "..", "testing", "fake-codex-app-server.ts");
const LIVE_KEY = "sk-fake-e2e";
const SDP = "v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\n";
const posixOnly = describe.skipIf(process.platform === "win32");

posixOnly("Live call e2e", () => {
  let child: ChildProcess;
  let home = "";
  let base = "";
  let output = "";
  let live: FakeOpenAiLive;
  /** while missing, the `steer` engine holds its turn open after its tool result */
  let steerGate = "";
  /** the fake claude's one-shot replies, by a marker in the prompt */
  let titleRoutes = "";
  /** while present, the `codexQueue` engine refuses a live steer */
  let queueSteerGate = "";

  /** Everything the harness printed: stdout is where server.log comes from. */
  const serverOutput = () => output;
  const post = async (path: string, body: unknown, headers: Record<string, string> = {}): Promise<{ status: number; body: unknown }> => {
    const res = await fetch(`${base}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  };
  const createBot = async (instanceId = "claude", model = "claude-fake"): Promise<{ id: string; threadId: string; name: string }> => {
    const { bot } = (await post("/api/bots", {})).body as { bot: { id: string; threadId: string; name: string } };
    const res = await fetch(`${base}/api/bots/${bot.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      // New bots start on Approve for me (51647a630); a guarded send needs the bot on Ask.
      body: JSON.stringify({ modelSelection: { instanceId, model }, approvalMode: "ask" }),
    });
    expect(res.status).toBe(200);
    // the opening thread keeps its own level, so it is set too
    const task = await fetch(`${base}/api/bots/${bot.id}/tasks/${bot.threadId}`, {
      method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ approvalMode: "ask" }),
    });
    expect(task.status).toBe(200);
    return bot;
  };
  const isBusy = async (botId: string): Promise<boolean> => {
    const { bots } = (await (await fetch(`${base}/api/bots`)).json()) as { bots: Array<{ id: string; busy?: boolean }> };
    return bots.find((bot) => bot.id === botId)?.busy === true;
  };
  const spokenTurnsLogged = () => serverOutput().split("text=(spoken)").length - 1;
  /** Starts a call and returns it with the fake's record of its session. */
  const startCall = async (botId: string, client: LiveCallState["client"] = "desktop") => {
    const before = live.sessions.length;
    const started = await post("/api/live/session", { botId, sdp: SDP, client });
    expect(started.status).toBe(201);
    const { call } = started.body as { call: LiveCallState };
    const session = live.sessions[before];
    expect(session).toBeDefined();
    return { started, call, session };
  };
  /** Generated thread titles (features.llmThreadTitles) on this server, on or off. */
  const setGeneratedTitles = async (on: boolean) => {
    const res = await fetch(`${base}/api/config`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ features: { llmThreadTitles: on } }),
    });
    expect(res.status).toBe(200);
  };

  beforeAll(async () => {
    chmodSync(FAKE_CLAUDE, 0o755);
    chmodSync(FAKE_ACP, 0o755);
    chmodSync(FAKE_CODEX, 0o755);
    live = await startFakeOpenAiLive();
    home = mkdtempSync(join(tmpdir(), "omb-live-call-"));
    mkdirSync(join(home, ".sagax"), { recursive: true });
    steerGate = join(home, "steer.gate");
    // the one-shot answers a call-title prompt that holds the spoken request
    titleRoutes = join(home, "title-routes.json");
    writeFileSync(titleRoutes, JSON.stringify({ "Requests:\nwhat is six times seven": "Times table question" }));
    queueSteerGate = join(home, "queue-steer.gate");
    writeFileSync(
      join(home, ".sagax", "config.json"),
      JSON.stringify({
        instances: {
          claude: {
            driver: "claudeAgent",
            environment: { FAKE_CLAUDE_REPLIES: JSON.stringify(["Six times seven is 42."]), FAKE_CLAUDE_TEXT_ROUTES: titleRoutes },
            config: { cli: FAKE_CLAUDE, permissionMode: "bypassPermissions" },
          },
          // pauses after its tool result until steerGate exists: a request
          // spoken then is steered into the running turn
          steer: {
            driver: "claudeAgent",
            environment: { FAKE_CLAUDE_MODE: "slow", FAKE_CLAUDE_SLOW_FINISH_GATE: steerGate },
            config: { cli: FAKE_CLAUDE, permissionMode: "bypassPermissions" },
          },
          // cannot steer and never finishes: a request made while it works waits in the queue
          acp: { driver: "geminiAgent", environment: { GEMINI_API_KEY: "gemini-test-key", FAKE_ACP_MODE: "hang" }, config: { cli: FAKE_ACP, fullAuto: true } },
          // parks its turn on a question and can steer, but refuses to while
          // queueSteerGate exists: a request made then waits in the queue until
          // the gate is cleared and Steer is pressed
          codexQueue: {
            driver: "codex",
            environment: { FAKE_CODEX_MODE: "question", FAKE_CODEX_ASK_HOLD: "1", FAKE_CODEX_STEER_ERROR_FILE: queueSteerGate },
            config: { cli: FAKE_CODEX },
          },
          // every turn asks permission to run a command
          asks: { driver: "geminiAgent", environment: { GEMINI_API_KEY: "gemini-test-key", FAKE_ACP_MODE: "permission" }, config: { cli: FAKE_ACP, fullAuto: false } },
          questions: { driver: "geminiAgent", environment: { GEMINI_API_KEY: "gemini-test-key", FAKE_ACP_MODE: "question" }, config: { cli: FAKE_ACP, fullAuto: false } },
        },
      }),
    );
    const port = await freePortBlock([0, 1]);
    base = `http://127.0.0.1:${port}`;
    child = spawn(process.execPath, [join(SERVER_DIR, "..", "index.ts")], {
      cwd: join(SERVER_DIR, "..", ".."),
      env: {
        ...(process.env.PATH ? { PATH: process.env.PATH } : {}),
        HOME: home,
        USERPROFILE: home,
        SAGAX_PORT: String(port),
        SAGAX_WEBHOOK_PORT: String(port + 1),
        SAGAX_OPENAI_LIVE_URL: live.url,
        SAGAX_OPENAI_API_KEY: LIVE_KEY,
        // Live calls are off in Sagax unless the server opts in
        SAGAX_LIVE_CALLS: "1",
        // The fake server's loopback caller represents the local account for both sessions.
        SAGAX_CREDENTIAL_VAULT_LOOPBACK: "1",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout!.on("data", (chunk) => (output += chunk));
    child.stderr!.on("data", (chunk) => (output += chunk));
    // Generous: a loaded machine can take most of a minute to boot the harness.
    const deadline = Date.now() + 90_000;
    for (;;) {
      try {
        if ((await fetch(`${base}/api/health`)).ok) break;
      } catch {
        /* not up yet */
      }
      if (Date.now() > deadline) throw new Error(`server never came up. output:\n${output}`);
      if (child.exitCode !== null) throw new Error(`server exited ${child.exitCode}. output:\n${output}`);
      await new Promise((r) => setTimeout(r, 150));
    }
  }, 120_000);

  afterAll(async () => {
    await waitForExit(child, { signal: "SIGTERM" });
    await live?.stop();
    if (home) await removeTempDir(home);
  });

  it("runs a spoken request through the bot and speaks the answer", async () => {
    const bot = await createBot();
    const sse = await openSse(`${base}/api/events`);
    try {
      const { started, call, session } = await startCall(bot.id);
      // the key goes to OpenAI and nowhere else
      expect(JSON.stringify(started.body)).not.toContain(LIVE_KEY);
      expect(call).toMatchObject({ botId: bot.id, threadId: bot.threadId, client: "desktop" });
      // the client's data channel may only hang up
      expect(session.body).toMatchObject({ session: { client: { data_channel: { allowed_client_events: ["session.close"] } } } });
      // a harness that is not a Cloud home runs on the person's own computer
      expect((session.body.session as { instructions: string }).instructions).toContain("runs in Sagax on the user's own computer.");
      await live.waitForAttach(session.id);
      await sse.until((frame) => frame.kind === "live.call" && frame.call?.callId === call.callId && frame.call?.status === "live");

      live.emit(session.id, { type: "session.input_transcript.delta", delta: "what is six times seven", start_ms: 100, end_ms: 900 });
      live.emit(session.id, { type: "session.delegation.created", offset_ms: 950, delegation: { id: "del_1", target: "client", type: "delegation" } });

      const asked = await sse.until(
        (frame) => frame.kind === "message" && frame.threadId === bot.threadId && frame.message?.role === "user" && frame.message?.via === "call",
      );
      expect(asked.message.text).toBe("what is six times seven");
      // the request carries the call it was spoken on
      expect(asked.message.callId).toBe(call.callId);
      const spoken = await live.waitForCommand(session.id, (c) => c.type === "session.commentary.append" && String(c.content).includes("42"), 20_000);
      expect(spoken.delegation_id).toBe("del_1");

      const ended = await post("/api/live/call/end", { callId: call.callId });
      expect(ended).toMatchObject({ status: 200, body: { call: { status: "ended", endReason: "hung-up" } } });
      expect(session.commands.some((c) => c.type === "session.close")).toBe(true);
      await sse.until((frame) => frame.kind === "live.call" && frame.call?.callId === call.callId && frame.call?.status === "ended");
      // The call went live, so it leaves one row in its chat: times and
      // length only (the fake reports 42 s of usage), never what was said.
      const row = await sse.until((frame) => frame.kind === "message" && frame.threadId === bot.threadId && frame.message?.kind === "call");
      expect(row.message).toMatchObject({
        role: "bot",
        text: `Call with ${bot.name} · 0:42`,
        call: { callId: call.callId, botId: bot.id, client: "desktop", startedAt: call.startedAt, seconds: 42, endReason: "hung-up" },
      });
      expect(row.message.call.endedAt).toBeGreaterThanOrEqual(call.startedAt);
      expect(JSON.stringify(row.message)).not.toMatch(/six times seven/i);
      const { messages } = (await (await fetch(`${base}/api/threads/${bot.threadId}/messages`)).json()) as { messages: Array<{ kind: string; call?: { callId: string } }> };
      expect(messages.filter((message) => message.kind === "call" && message.call?.callId === call.callId)).toHaveLength(1);
      // The summary line is printed as the call finishes; the pipe can
      // deliver it a moment after the HTTP answer.
      await expect.poll(serverOutput, { timeout: 5_000 }).toMatch(/\[live\] call ended bot=\S+ .*client=desktop .*end=hung-up/);
      // the turn ran and was logged, without the words that started it
      expect(serverOutput()).toContain("text=(spoken)");
      expect(serverOutput()).not.toMatch(/six times seven/i);
      expect(serverOutput()).not.toContain(LIVE_KEY);
      expect(JSON.stringify(sse.frames)).not.toContain(LIVE_KEY);
    } finally {
      sse.close();
    }
  }, 40_000);

  // The first call comes from a web browser (a Cloud's page): the second
  // client is told where it is, not "on this computer".
  it("answers 409 with the running call to a second client", async () => {
    const bot = await createBot();
    const { call, session } = await startCall(bot.id, "web");
    await live.waitForAttach(session.id);

    const second = await post("/api/live/session", { botId: bot.id, sdp: SDP, client: "ios" });
    expect(second.status).toBe(409);
    expect((second.body as { activeCall: LiveCallState }).activeCall).toMatchObject({ callId: call.callId, client: "web" });
    // the refused start did not reach OpenAI
    expect(live.sessions.at(-1)).toBe(session);

    const ended = await post("/api/live/call/end", { callId: call.callId });
    expect(ended).toMatchObject({ status: 200, body: { call: { callId: call.callId, status: "ended" } } });
  }, 40_000);

  it("queues a spoken request while the bot is busy, and the drained turn still keeps the words out of the log", async () => {
    const bot = await createBot("acp", "fake-model");
    const sse = await openSse(`${base}/api/events`);
    try {
      expect((await post(`/api/bots/${bot.id}/messages`, { text: "first" })).status).toBe(202);
      await expect.poll(() => isBusy(bot.id), { timeout: 20_000 }).toBe(true);
      const { call, session } = await startCall(bot.id);
      await live.waitForAttach(session.id);

      // #4216: a new request said while the bot works starts beside it; one
      // that needs the running result ("then ...") waits in the queue
      live.emit(session.id, { type: "session.input_transcript.delta", delta: "then spell the word banana", start_ms: 100, end_ms: 900 });
      live.emit(session.id, { type: "session.delegation.created", offset_ms: 950, delegation: { id: "del_q", target: "client", type: "delegation" } });
      await sse.until(
        (frame) => frame.kind === "bot.queued" && (frame.queues?.[bot.threadId] ?? []).some((item: { text?: string }) => item.text === "then spell the word banana"),
        20_000,
      );

      // Stop frees the thread: the spoken line leaves the queue as its own turn
      const logged = spokenTurnsLogged();
      await post(`/api/bots/${bot.id}/interrupt`, {});
      const drained = await sse.until(
        (frame) => frame.kind === "message" && frame.threadId === bot.threadId && frame.message?.text === "then spell the word banana",
        20_000,
      );
      expect(drained.message).toMatchObject({ role: "user", via: "call", callId: call.callId });
      await expect.poll(spokenTurnsLogged, { timeout: 10_000 }).toBeGreaterThan(logged);
      expect(serverOutput()).not.toMatch(/banana/i);

      await post(`/api/bots/${bot.id}/interrupt`, {});
      await expect.poll(() => isBusy(bot.id), { timeout: 20_000 }).toBe(false);
      expect(await post("/api/live/call/end", { callId: call.callId })).toMatchObject({ status: 200 });
    } finally {
      sse.close();
    }
  }, 60_000);

  it("stops waiting for a queued spoken request once it is cancelled in the chat", async () => {
    const bot = await createBot("acp", "fake-model");
    const sse = await openSse(`${base}/api/events`);
    try {
      const { call, session } = await startCall(bot.id);
      await live.waitForAttach(session.id);
      // a spoken request starts a turn that does not finish on its own
      live.emit(session.id, { type: "session.input_transcript.delta", delta: "check the build", start_ms: 100, end_ms: 900 });
      live.emit(session.id, { type: "session.delegation.created", offset_ms: 950, delegation: { id: "del_a", target: "client", type: "delegation" } });
      await expect.poll(() => isBusy(bot.id), { timeout: 20_000 }).toBe(true);
      // the next one waits in the queue: it needs the running result (#4216)
      live.emit(session.id, { type: "session.input_transcript.delta", delta: "then run the tests", start_ms: 2_000, end_ms: 2_800 });
      live.emit(session.id, { type: "session.delegation.created", offset_ms: 2_850, delegation: { id: "del_b", target: "client", type: "delegation" } });
      const waiting = await sse.until(
        (frame) => frame.kind === "bot.queued" && (frame.queues?.[bot.threadId] ?? []).some((item: { text?: string }) => item.text === "then run the tests"),
        20_000,
      );
      const { queueId } = (waiting.queues[bot.threadId] as Array<{ queueId: string; text: string }>).find((item) => item.text === "then run the tests")!;

      // cancelled in the chat (editing a queued line cancels it too), it never arrives
      const cancelled = await fetch(`${base}/api/bots/${bot.id}/queue/${queueId}`, {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ threadId: bot.threadId }),
      });
      expect(cancelled.status).toBe(200);
      // Stop ends the first request's turn without an answer: with nothing
      // left waiting, the voice says where the result is
      await post(`/api/bots/${bot.id}/interrupt`, {});
      await live.waitForCommand(session.id, (c) => c.type === "session.commentary.append" && c.content === LIVE_COPY.noAnswer, 20_000);
      expect(await post("/api/live/call/end", { callId: call.callId })).toMatchObject({ status: 200 });
    } finally {
      sse.close();
    }
  }, 60_000);

  it("steers a request spoken while the bot works into its turn, with the call's id", async () => {
    rmSync(steerGate, { force: true });
    const bot = await createBot("steer", "claude-fake");
    const sse = await openSse(`${base}/api/events`);
    let callId = "";
    try {
      const { call, session } = await startCall(bot.id);
      callId = call.callId;
      await live.waitForAttach(session.id);
      expect((await post(`/api/bots/${bot.id}/messages`, { text: "start the report" })).status).toBe(202);
      // the fake holds its turn open after the tool result: a request said now is steered
      await sse.until((frame) => frame.kind === "message" && frame.threadId === bot.threadId && frame.message?.kind === "activity", 20_000);
      // a correction of the running work steers it (#4216)
      live.emit(session.id, { type: "session.input_transcript.delta", delta: "actually, add the totals", start_ms: 100, end_ms: 900 });
      live.emit(session.id, { type: "session.delegation.created", offset_ms: 950, delegation: { id: "del_steer", target: "client", type: "delegation" } });
      const steered = await sse.until(
        (frame) => frame.kind === "message" && frame.threadId === bot.threadId && frame.message?.role === "user" && frame.message?.steered === true,
        20_000,
      );
      expect(steered.message).toMatchObject({ text: "actually, add the totals", via: "call", callId: call.callId });
    } finally {
      writeFileSync(steerGate, "finish");
      await expect.poll(() => isBusy(bot.id), { timeout: 20_000 }).toBe(false);
      if (callId) await post("/api/live/call/end", { callId });
      sse.close();
    }
  }, 60_000);

  // The engine refused the live steer, so the spoken request waits in the
  // queue. Pressing Steer in a client folds it into the running turn later:
  // it is still the call's line, and says so.
  it("keeps the call's id on a queued spoken request that is steered from the queue", async () => {
    writeFileSync(queueSteerGate, "refuse live steers until this test clears the gate");
    const { instances } = (await (await fetch(`${base}/api/instances`)).json()) as { instances: Array<{ instanceId: string; models: { default: string } }> };
    const bot = await createBot("codexQueue", instances.find((instance) => instance.instanceId === "codexQueue")!.models.default);
    type Line = { id: string; role: string; text?: string; steered?: boolean; via?: string; callId?: string; card?: { requestId?: string } };
    const lines = async (): Promise<Line[]> => ((await (await fetch(`${base}/api/threads/${bot.threadId}/messages`)).json()) as { messages: Line[] }).messages;
    const sse = await openSse(`${base}/api/events`);
    let callId = "";
    try {
      // The turn parks on a question before the call starts, so the call takes
      // the next spoken request for a new one, not for the answer.
      expect((await post(`/api/bots/${bot.id}/messages`, { text: "first gated turn" })).status).toBe(202);
      await expect.poll(async () => (await lines()).some((line) => line.card?.requestId), { timeout: 20_000 }).toBe(true);
      const { call, session } = await startCall(bot.id);
      callId = call.callId;
      await live.waitForAttach(session.id);

      // a correction steers (#4216); the engine refuses the live steer here
      live.emit(session.id, { type: "session.input_transcript.delta", delta: "actually, steer these queued words", start_ms: 100, end_ms: 900 });
      live.emit(session.id, { type: "session.delegation.created", offset_ms: 950, delegation: { id: "del_queue_steer", target: "client", type: "delegation" } });
      const waiting = await sse.until(
        (frame) => frame.kind === "bot.queued" && (frame.queues?.[bot.threadId] ?? []).some((item: { text?: string }) => item.text === "actually, steer these queued words"),
        20_000,
      );
      const { queueId } = (waiting.queues[bot.threadId] as Array<{ queueId: string; text: string }>).find((item) => item.text === "actually, steer these queued words")!;
      // waiting in the queue, it is not in the transcript yet
      expect((await lines()).some((line) => line.text === "actually, steer these queued words")).toBe(false);

      rmSync(queueSteerGate, { force: true });
      const steered = await post(`/api/bots/${bot.id}/queue/${queueId}/steer`, { threadId: bot.threadId });
      expect(steered).toMatchObject({ status: 200, body: { ok: true, steered: true, queueIds: [queueId] } });
      const line = { text: "actually, steer these queued words", steered: true, via: "call", callId: call.callId };
      expect((steered.body as { messages: unknown[] }).messages).toEqual([expect.objectContaining(line)]);
      expect((await lines()).find((m) => m.text === "actually, steer these queued words")).toMatchObject(line);
    } finally {
      await post(`/api/bots/${bot.id}/interrupt`, { threadId: bot.threadId });
      await expect.poll(() => isBusy(bot.id), { timeout: 20_000 }).toBe(false);
      if (callId) await post("/api/live/call/end", { callId });
      sse.close();
    }
  }, 60_000);

  // A phone reaches the harness through the companion, as this computer's
  // own requests: only the companion can say the phone was unpaired.
  it("ends a phone's call, and refuses it another, once the companion says it was unpaired", async () => {
    const bot = await createBot();
    const phone = { "x-openmausbot-companion": "1", "x-openmausbot-companion-device": "phone-e2e" };
    const sse = await openSse(`${base}/api/events`);
    try {
      const before = live.sessions.length;
      const started = await post("/api/live/session", { botId: bot.id, sdp: SDP, client: "ios" }, phone);
      expect(started.status).toBe(201);
      const { call } = started.body as { call: LiveCallState };
      const session = live.sessions[before];
      await live.waitForAttach(session.id);
      await sse.until((frame) => frame.kind === "live.call" && frame.call?.callId === call.callId && frame.call?.status === "live");

      // another phone's unpairing is not this call's business
      expect(await post("/api/live/device-revoked", {}, { ...phone, "x-openmausbot-companion-device": "phone-other" }))
        .toEqual({ status: 200, body: { call: null } });
      expect(await post("/api/live/device-revoked", {}, phone)).toMatchObject({ status: 200, body: { call: { callId: call.callId } } });
      await live.waitForCommand(session.id, (c) => c.type === "session.close", 5_000);
      const ended = await sse.until(
        (frame) => frame.kind === "live.call" && frame.call?.callId === call.callId && frame.call?.status === "ended",
        10_000,
      );
      expect(ended.call).toMatchObject({ endReason: "signed-out", error: LIVE_COPY.unpaired });
      const again = await post("/api/live/session", { botId: bot.id, sdp: SDP, client: "ios" }, phone);
      expect(again.status).toBe(401);
      await expect.poll(serverOutput, { timeout: 5_000 }).toMatch(/\[live\] call ended .*client=ios .*end=signed-out/);
    } finally {
      sse.close();
    }
  }, 40_000);

  // A worker such as the Slack relay sends through the guarded route, for
  // someone else and as this computer. The caller did not type that line, so
  // the voice never reads it (or its answer) back as "what you typed".
  it("never reads back a line a worker relayed into the call's chat as the caller's own", async () => {
    const bot = await createBot();
    const { call, session } = await startCall(bot.id);
    type Line = { id: string; role: string; text?: string; relayed?: boolean; requestMessageId?: string; turnTerminal?: boolean };
    const lines = async () => ((await (await fetch(`${base}/api/threads/${bot.threadId}/messages`)).json()) as { messages: Line[] }).messages;
    try {
      await live.waitForAttach(session.id);
      const page = (await (await fetch(`${base}/api/threads/${bot.threadId}/messages?limit=0`)).json()) as { activeLeafId?: string | null };
      const relayed = await post(`/api/bots/${bot.id}/messages/guarded`, {
        threadId: bot.threadId, sendId: "slackjob_live_call_relay_1", text: "relayed from Slack",
        expectedActiveLeafId: page.activeLeafId ?? null, onBehalfOf: { email: "ada@example.test", name: "Ada" },
      });
      expect(relayed.status, JSON.stringify(relayed.body)).toBe(202);
      const relayedId = (relayed.body as { message: { id: string } }).message.id;
      // the bot answers it in the chat, and the thread is free again
      await expect.poll(async () => (await lines()).some((m) => m.requestMessageId === relayedId && m.turnTerminal), { timeout: 20_000 }).toBe(true);
      await expect.poll(() => isBusy(bot.id), { timeout: 20_000 }).toBe(false);

      // A line the caller typed is read back; the relayed one before it was not.
      expect((await post(`/api/bots/${bot.id}/messages`, { threadId: bot.threadId, text: "typed on the desktop", sendId: "typed-live-call-e2e-0001" })).status).toBe(202);
      await live.waitForCommand(session.id, (c) => c.type === "session.commentary.append" && String(c.content).includes("typed on the desktop"), 20_000);
      const said = session.commands.filter((c) => c.type === "session.commentary.append").map((c) => String(c.content));
      expect(said).toHaveLength(1);
      expect(said[0]).not.toContain("relayed from Slack");

      const stored = await lines();
      expect(stored.find((m) => m.id === relayedId)).toMatchObject({ role: "user", relayed: true });
      expect(stored.find((m) => m.text === "typed on the desktop")?.relayed).toBeUndefined();
    } finally {
      await post("/api/live/call/end", { callId: call.callId });
    }
  }, 60_000);

  // A card approved by voice says so, on the card and in the decision log.
  it("approves a card by voice and marks it as decided on the call", async () => {
    const bot = await createBot("asks", "fake-model");
    const { call, session } = await startCall(bot.id);
    try {
      await live.waitForAttach(session.id);
      live.emit(session.id, { type: "session.input_transcript.delta", delta: "run the check", start_ms: 100, end_ms: 900 });
      live.emit(session.id, { type: "session.delegation.created", offset_ms: 950, delegation: { id: "del_p", target: "client", type: "delegation" } });
      await live.waitForCommand(session.id, (c) => c.type === "session.instructions.append" && String(c.content).includes("Allow once, or deny?"), 20_000);
      live.emit(session.id, { type: "session.input_transcript.delta", delta: "yes", start_ms: 5_000, end_ms: 5_300 });
      live.emit(session.id, { type: "session.delegation.created", offset_ms: 5_400, delegation: { id: "del_y", target: "client", type: "delegation" } });
      type Card = { requestId?: string; answered?: string; answeredBy?: unknown };
      const approved = async () => {
        const { messages } = (await (await fetch(`${base}/api/threads/${bot.threadId}/messages`)).json()) as { messages: Array<{ card?: Card }> };
        return messages.find((m) => m.card?.requestId && m.card.answered === "allow")?.card;
      };
      await expect.poll(approved, { timeout: 20_000 }).toMatchObject({ answeredBy: { kind: "loopback", via: "call" } });
      const requestId = (await approved())!.requestId;
      const decision = async () => ((await (await fetch(`${base}/api/decisions`)).json()) as { decisions: Array<{ requestId?: string; decision: string; via?: string }> })
        .decisions.find((row) => row.requestId === requestId && row.decision === "user-approved");
      await expect.poll(decision, { timeout: 10_000 }).toMatchObject({ via: "call" });
    } finally {
      await post("/api/live/call/end", { callId: call.callId });
    }
  }, 60_000);

  it("reports a rejected question answer honestly and can retry it after the provider settles", async () => {
    const bot = await createBot("questions", "fake-model");
    const { call, session } = await startCall(bot.id);
    try {
      await live.waitForAttach(session.id);
      live.emit(session.id, { type: "session.input_transcript.delta", delta: "ask me which color", start_ms: 100, end_ms: 900 });
      live.emit(session.id, { type: "session.delegation.created", offset_ms: 950, delegation: { id: "del_question", target: "client" } });
      await live.waitForCommand(session.id, (c) => c.type === "session.instructions.append" && String(c.content).includes("Which color"), 20_000);
      type Line = { id: string; role: string; replyToId?: string; via?: string; callId?: string; card?: { requestId?: string; answered?: string; answeredText?: string; answeredBy?: unknown } };
      const lines = async (): Promise<Line[]> => ((await (await fetch(`${base}/api/threads/${bot.threadId}/messages`)).json()) as { messages: Line[] }).messages;
      const original = (await lines()).find((m) => m.card?.requestId)!;
      live.emit(session.id, { type: "session.input_transcript.delta", delta: "Purple", start_ms: 5_000, end_ms: 5_300 });
      live.emit(session.id, { type: "session.delegation.created", offset_ms: 5_400, delegation: { id: "del_rejected", target: "client" } });
      await live.waitForCommand(session.id, (c) => c.type === "session.commentary.append" && String(c.content).includes("could not be saved"), 5_000);
      expect((await lines()).find((m) => m.id === original.id)?.card).not.toHaveProperty("answeredText");
      expect(session.commands.some((c) => c.type === "session.thinking.append" && c.content === LIVE_COPY.answerPassed)).toBe(false);
      await expect.poll(() => isBusy(bot.id), { timeout: 5_000 }).toBe(false);

      live.emit(session.id, { type: "session.input_transcript.delta", delta: "Blue", start_ms: 8_000, end_ms: 8_300 });
      live.emit(session.id, { type: "session.delegation.created", offset_ms: 8_400, delegation: { id: "del_retry", target: "client" } });
      await expect.poll(async () => (await lines()).find((m) => m.id === original.id)?.card, { timeout: 10_000 }).toMatchObject({ answered: "answer", answeredText: "Blue", answeredBy: { kind: "loopback", via: "call" } });
      expect((await lines()).find((m) => m.role === "user" && m.replyToId === original.id)).toMatchObject({ via: "call", callId: call.callId });
      expect(serverOutput()).not.toContain("text=Blue");
    } finally {
      await post("/api/bots/" + bot.id + "/interrupt", { threadId: bot.threadId });
      await post("/api/live/call/end", { callId: call.callId });
    }
  }, 40_000);

  it("delivers a spoken answer to a persistent question after its turn is stopped", async () => {
    const bot = await createBot("questions", "fake-model");
    const { call, session } = await startCall(bot.id);
    try {
      await live.waitForAttach(session.id);
      live.emit(session.id, { type: "session.input_transcript.delta", delta: "ask me which color", start_ms: 100, end_ms: 900 });
      live.emit(session.id, { type: "session.delegation.created", offset_ms: 950, delegation: { id: "del_stopped_question", target: "client" } });
      await live.waitForCommand(session.id, (c) => c.type === "session.instructions.append" && String(c.content).includes("Which color"), 20_000);
      type Line = { id: string; role: string; replyToId?: string; via?: string; callId?: string; card?: { requestId?: string; answered?: string; answeredText?: string; answeredBy?: unknown } };
      const lines = async (): Promise<Line[]> => ((await (await fetch(`${base}/api/threads/${bot.threadId}/messages`)).json()) as { messages: Line[] }).messages;
      const original = (await lines()).find((m) => m.card?.requestId)!;
      expect((await post(`/api/bots/${bot.id}/interrupt`, { threadId: bot.threadId })).status).toBe(200);
      // The parked question turn settles about 5 s after the interrupt;
      // Vitest 5 no longer grants a poll one last attempt past its timeout.
      await expect.poll(() => isBusy(bot.id), { timeout: 15_000 }).toBe(false);
      live.emit(session.id, { type: "session.input_transcript.delta", delta: "Green", start_ms: 5_000, end_ms: 5_300 });
      live.emit(session.id, { type: "session.delegation.created", offset_ms: 5_400, delegation: { id: "del_late", target: "client" } });
      await expect.poll(async () => (await lines()).find((m) => m.id === original.id)?.card, { timeout: 5_000 }).toMatchObject({ answered: "answer", answeredText: "Green", answeredBy: { kind: "loopback", via: "call" } });
      expect((await lines()).find((m) => m.role === "user" && m.replyToId === original.id)).toMatchObject({ via: "call", callId: call.callId });
      expect(serverOutput()).not.toContain("text=Green");
    } finally {
      await post(`/api/bots/${bot.id}/interrupt`, { threadId: bot.threadId });
      await post("/api/live/call/end", { callId: call.callId });
    }
  }, 40_000);

  it("ends the call and tells clients when the sideband drops", async () => {
    const bot = await createBot();
    const sse = await openSse(`${base}/api/events`);
    try {
      const { call, session } = await startCall(bot.id);
      await live.waitForAttach(session.id);
      await sse.until((frame) => frame.kind === "live.call" && frame.call?.callId === call.callId && frame.call?.status === "live");

      live.dropSideband(session.id);

      const ended = await sse.until(
        (frame) => frame.kind === "live.call" && frame.call?.callId === call.callId && frame.call?.status === "ended",
      );
      expect(ended).toMatchObject({ botId: bot.id, threadId: bot.threadId, call: { endReason: "sideband-lost" } });
      // it went live before it dropped, so it still leaves its one row
      const row = await sse.until((frame) => frame.kind === "message" && frame.threadId === bot.threadId && frame.message?.kind === "call");
      expect(row.message.call).toMatchObject({ callId: call.callId, endReason: "sideband-lost" });
      // a client that connects now sees no call, and the slot is free again
      const current = await (await fetch(`${base}/api/live/call`)).json();
      expect(current).toEqual({ call: null });
      await expect.poll(serverOutput, { timeout: 5_000 }).toContain("end=sideband-lost");
    } finally {
      sse.close();
    }
  }, 40_000);

  it("leaves no row for a call that never went live", async () => {
    const bot = await createBot();
    const sse = await openSse(`${base}/api/events`);
    let callId = "";
    try {
      // 404, not 401: Node's WebSocket retries a refused 401 upgrade, and the
      // retry is accepted, so the call would go live and stay open.
      live.refuseNextAttach(404);
      const { call } = await startCall(bot.id);
      callId = call.callId;
      await sse.until((frame) => frame.kind === "live.call" && frame.call?.callId === call.callId && frame.call?.status === "ended", 20_000);
      expect(sse.frames.some((frame) => frame.kind === "live.call" && frame.call?.callId === call.callId && frame.call?.status === "live")).toBe(false);
      const { messages } = (await (await fetch(`${base}/api/threads/${bot.threadId}/messages`)).json()) as { messages: Array<{ kind: string }> };
      expect(messages.some((message) => message.kind === "call")).toBe(false);
    } finally {
      if (callId) await post("/api/live/call/end", { callId });
      await expect.poll(() => isBusy(bot.id), { timeout: 20_000 }).toBe(false);
      sse.close();
    }
  }, 40_000);

  // Titles follow the setting as a call ends. The first call ends with generated
  // titles off and keeps "Call with <bot>"; the second, with them on, is named
  // from what was asked on it. Whether the first stayed untitled is read only
  // after the second's title has arrived, so the check waits on an event (a
  // title one-shot that had wrongly been started for the first call would have
  // finished by then), not on a clock.
  it("names a call from what was asked on it when generated titles are on, and never one that ended while they were off", async () => {
    const quiet = await createBot();
    const named = await createBot();
    const sse = await openSse(`${base}/api/events`);
    let callId = "";
    /** One call on `bot`: asks for six times seven, hears the answer, hangs up. Resolves with the row it left. */
    const askAndHangUp = async (bot: { id: string; threadId: string }) => {
      const { call, session } = await startCall(bot.id);
      callId = call.callId;
      await live.waitForAttach(session.id);
      live.emit(session.id, { type: "session.input_transcript.delta", delta: "what is six times seven", start_ms: 100, end_ms: 900 });
      live.emit(session.id, { type: "session.delegation.created", offset_ms: 950, delegation: { id: `del_${bot.id}`, target: "client", type: "delegation" } });
      await live.waitForCommand(session.id, (c) => c.type === "session.commentary.append" && String(c.content).includes("42"), 20_000);
      expect(await post("/api/live/call/end", { callId })).toMatchObject({ status: 200 });
      return sse.until((frame) => frame.kind === "message" && frame.threadId === bot.threadId && frame.message?.kind === "call", 10_000);
    };
    try {
      const first = await askAndHangUp(quiet);
      expect(first.message.call.title).toBeUndefined();

      await setGeneratedTitles(true);
      const second = await askAndHangUp(named);
      // written first, untitled; the title arrives as a patch of the same row
      expect(second.message.call.title).toBeUndefined();
      const titled = await sse.until(
        (frame) => frame.kind === "message.patch" && frame.message?.id === second.message.id && typeof frame.message?.call?.title === "string",
        15_000,
      );
      expect(titled.message.call).toMatchObject({ callId: second.message.call.callId, title: "Times table question" });
      expect(titled.message.text).toBe(second.message.text);

      // Only a new session proves that the stored title reaches the voice once.
      await expect.poll(() => isBusy(named.id), { timeout: 20_000 }).toBe(false);
      // A personal server is one account: the computer's call hears what a paired device typed.
      const pairing = (await post("/api/auth/pairing", { label: "Paired phone", scopes: ["client"] })).body as { code: string };
      const paired = (await post("/api/auth/pair", { code: pairing.code })).body as { token: string };
      const typed = await fetch(`${base}/api/bots/${named.id}/messages`, {
        method: "POST", headers: { "content-type": "application/json", origin: base, authorization: `Bearer ${paired.token}` },
        body: JSON.stringify({ threadId: named.threadId, text: "typed on the paired phone" }),
      });
      expect(typed.status).toBe(202);
      const settled = async () => {
        const { messages } = (await (await fetch(`${base}/api/threads/${named.threadId}/messages`)).json()) as { messages: Array<{ role: string; kind: string; text?: string; sender?: { id?: string } }> };
        const at = messages.findIndex((message) => message.text === "typed on the paired phone" && !!message.sender?.id);
        return at >= 0 && messages.slice(at + 1).some((message) => message.role === "bot" && message.kind === "text") && !(await isBusy(named.id));
      };
      await expect.poll(settled, { timeout: 20_000 }).toBe(true);
      const resumed = await startCall(named.id);
      callId = resumed.call.callId;
      await live.waitForAttach(resumed.session.id);
      const history = JSON.stringify((resumed.session.body.session as { input?: unknown }).input ?? []);
      expect(history.match(/Times table question/g)).toHaveLength(1);
      expect(history).toContain("what is six times seven");
      expect(history).toContain("typed on the paired phone");
      expect(history).not.toContain("Call with");

      // the first call ended with titles off: it was never titled or patched
      const { messages } = (await (await fetch(`${base}/api/threads/${quiet.threadId}/messages`)).json()) as { messages: Array<{ id: string; call?: { title?: string } }> };
      expect(messages.find((message) => message.id === first.message.id)?.call?.title).toBeUndefined();
      expect(sse.frames.some((frame) => frame.kind === "message.patch" && frame.message?.id === first.message.id)).toBe(false);
    } finally {
      // the rest of this suite runs with generated titles off
      await setGeneratedTitles(false);
      if (callId) await post("/api/live/call/end", { callId });
      for (const bot of [quiet, named]) await expect.poll(() => isBusy(bot.id), { timeout: 20_000 }).toBe(false);
      sse.close();
    }
  }, 90_000);

  // The row records a call for people. The next call's voice starts from the
  // chat's text lines (liveHistoryFor), and the row is not one of them.
  it("keeps a finished call's row out of the next call's voice history", async () => {
    const bot = await createBot();
    const first = await startCall(bot.id);
    try {
      await live.waitForAttach(first.session.id);
      live.emit(first.session.id, { type: "session.input_transcript.delta", delta: "what is six times seven", start_ms: 100, end_ms: 900 });
      live.emit(first.session.id, { type: "session.delegation.created", offset_ms: 950, delegation: { id: "del_history", target: "client", type: "delegation" } });
      await live.waitForCommand(first.session.id, (c) => c.type === "session.commentary.append" && String(c.content).includes("42"), 20_000);
      await expect.poll(() => isBusy(bot.id), { timeout: 20_000 }).toBe(false);
    } finally {
      // the first call ends here, which writes its row
      await post("/api/live/call/end", { callId: first.call.callId });
      await expect.poll(() => isBusy(bot.id), { timeout: 20_000 }).toBe(false);
    }
    const lines = async () => ((await (await fetch(`${base}/api/threads/${bot.threadId}/messages`)).json()) as { messages: Array<{ kind: string }> }).messages;
    await expect.poll(async () => (await lines()).some((message) => message.kind === "call"), { timeout: 10_000 }).toBe(true);

    const second = await startCall(bot.id);
    try {
      const history = JSON.stringify((second.session.body.session as { input?: unknown }).input ?? []);
      // the chat's text is there; the row that records the first call is not
      expect(history).toContain("what is six times seven");
      expect(history).not.toContain("Call with");
    } finally {
      await post("/api/live/call/end", { callId: second.call.callId });
      await expect.poll(() => isBusy(bot.id), { timeout: 20_000 }).toBe(false);
    }
  }, 60_000);

  // The row is for a chat that still exists: a call whose bot is deleted
  // while it runs ends as "deleted", writes nothing, and counts no error.
  it("leaves no row, and no error, for a call whose bot is deleted during it", async () => {
    const bot = await createBot();
    const sse = await openSse(`${base}/api/events`);
    let callId = "";
    try {
      const { call, session } = await startCall(bot.id);
      callId = call.callId;
      await live.waitForAttach(session.id);
      await sse.until((frame) => frame.kind === "live.call" && frame.call?.callId === call.callId && frame.call?.status === "live");
      expect((await fetch(`${base}/api/bots/${bot.id}`, { method: "DELETE" })).status).toBeLessThan(300);
      const ended = await sse.until((frame) => frame.kind === "live.call" && frame.call?.callId === call.callId && frame.call?.status === "ended", 20_000);
      expect(ended.call.endReason).toBe("deleted");
      await expect.poll(serverOutput, { timeout: 5_000 }).toMatch(/\[live\] call ended bot=\S+ .*end=deleted errors=none/);
      expect(sse.frames.some((frame) => frame.kind === "message" && frame.message?.kind === "call")).toBe(false);
      // the line is free again
      expect(await (await fetch(`${base}/api/live/call`)).json()).toEqual({ call: null });
    } finally {
      if (callId) await post("/api/live/call/end", { callId });
      await expect.poll(() => isBusy(bot.id), { timeout: 20_000 }).toBe(false);
      sse.close();
    }
  }, 40_000);
});

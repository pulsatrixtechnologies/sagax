// Who a turn is booked to, end to end: boots the real harness against the
// fake engines in a disposable home, sends as this machine (loopback) and as
// a paired person, and reads the usage ledger file back. A turn belongs to
// the sender of the message that started it: a second person's queued or
// steered words, or pressing Steer, never re-book it; a queued message's own
// turn is booked to its sender; a guarded relay (the Slack worker) names the
// person it acts for.
//
// POSIX-gated like the other CLI e2es (the fakes are shebang scripts).
import { spawn, type ChildProcess } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freePortBlock } from "./testing/ports.ts";

const SERVER_DIR = dirname(fileURLToPath(import.meta.url));
const FAKE_CLAUDE = join(SERVER_DIR, "testing", "fake-claude-cli.ts");
const FAKE_ACP = join(SERVER_DIR, "testing", "fake-acp-cli.ts");
const FAKE_CODEX = join(SERVER_DIR, "testing", "fake-codex-app-server.ts");
const PORT = await freePortBlock([0, 1]);
const BASE = `http://127.0.0.1:${PORT}`;
const posixOnly = describe.skipIf(process.platform === "win32");

posixOnly("usage attribution e2e", () => {
  let child: ChildProcess;
  let home: string;
  let stderr = "";
  let finishGate: string;
  let codexSteerGate: string;
  let costState: string;
  let acpRpcLog: string;

  type Reply = { status: number; body: any };
  const request = async (headers: Record<string, string>, method: string, path: string, body?: unknown): Promise<Reply> => {
    const res = await fetch(`${BASE}${path}`, {
      method,
      headers: { ...headers, ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  const api = (method: string, path: string, body?: unknown) => request({}, method, path, body);
  const getBot = async (id: string) => (await api("GET", "/api/bots")).body.bots.find((b: any) => b.id === id);
  const PERSON = "Safari on Mac";
  const asPerson = async (scopes?: string[]) => {
    const opened = await api("POST", "/api/auth/pairing", scopes ? { scopes } : {});
    expect(opened.status).toBe(200);
    const paired = await fetch(`${BASE}/api/auth/pair`, {
      method: "POST",
      headers: { "content-type": "application/json", "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) Safari/605.1" },
      body: JSON.stringify({ code: opened.body.code }),
    });
    const session = (await paired.json()) as any;
    expect(session.session.label).toBe(PERSON);
    return (method: string, path: string, body?: unknown) => request({ authorization: `Bearer ${session.token}` }, method, path, body);
  };
  const waitFor = async (predicate: () => Promise<boolean> | boolean, what: string, ms = 30_000) => {
    const deadline = Date.now() + ms;
    while (!(await predicate())) {
      if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}. stderr: ${stderr.slice(-2000)}`);
      await new Promise((r) => setTimeout(r, 100));
    }
  };
  /** The ledger rows for one bot (or one room's speakers), oldest first. */
  const ledger = (botId: string) => {
    const file = join(home, ".sagax", "usage", `${new Date().toISOString().slice(0, 7)}.jsonl`);
    if (!existsSync(file)) return [];
    return readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line)).filter((row) => row.botId === botId);
  };
  const newBot = async (instanceId: string, model: string) => {
    const created = (await api("POST", "/api/bots")).body.bot;
    // New bots start on Approve for me (51647a630); a guarded send needs the bot on Ask.
    await api("PATCH", `/api/bots/${created.id}`, { modelSelection: { instanceId, model }, approvalMode: "ask", computer: "off" }); // computer off: no Local VM attaches on a machine that has a container runtime
    // the opening thread keeps its own level, so it is set too
    await api("PATCH", `/api/bots/${created.id}/tasks/${created.threadId}`, { approvalMode: "ask" });
    return created as { id: string; threadId: string };
  };
  /** Prompts the hanging ACP engine holds. "busy" turns true before the
   * prompt reaches the engine; an interrupt before that stops a turn that
   * never ran, which spends nothing and books nothing. */
  const acpPrompts = () => existsSync(acpRpcLog)
    ? readFileSync(acpRpcLog, "utf8").split("\n").filter((line) => line.includes('"method":"session/prompt"')).length
    : 0;
  const owner = { kind: "owner" };
  const person = { kind: "user", label: PERSON };

  beforeAll(async () => {
    for (const fake of [FAKE_CLAUDE, FAKE_ACP, FAKE_CODEX]) chmodSync(fake, 0o755);
    home = mkdtempSync(join(tmpdir(), "omb-attribution-"));
    mkdirSync(join(home, ".sagax"), { recursive: true });
    finishGate = join(home, "finish-steered-turn.gate");
    codexSteerGate = join(home, "codex-steer-refused.gate");
    costState = join(home, "claude-cost-state");
    acpRpcLog = join(home, "acp-rpc.jsonl");
    mkdirSync(costState);
    writeFileSync(
      join(home, ".sagax", "config.json"),
      JSON.stringify({
        instances: {
          claude: { driver: "claudeAgent", config: { cli: FAKE_CLAUDE, permissionMode: "bypassPermissions" } },
          // Both pricing fixtures must end with a reply. A trailing tool
          // schedules an unfinished-turn continuation with its own charge.
          claudeResumed: {
            driver: "claudeAgent",
            environment: {
              FAKE_CLAUDE_COST_STATE: costState,
              FAKE_CLAUDE_TOOL_CALLS: "[]",
              FAKE_CLAUDE_EXIT_AFTER_TURN: "1",
              FAKE_CLAUDE_LAUNCH_LOG: join(costState, "launches.jsonl"),
            },
            config: { cli: FAKE_CLAUDE, permissionMode: "bypassPermissions" },
          },
          claudeSlow: {
            driver: "claudeAgent",
            environment: { FAKE_CLAUDE_MODE: "slow", FAKE_CLAUDE_SLOW_FINISH_GATE: finishGate },
            config: { cli: FAKE_CLAUDE, permissionMode: "bypassPermissions" },
          },
          // no live session: a message while busy waits in the server-side queue
          acp: { driver: "geminiAgent", environment: { GEMINI_API_KEY: "gemini-test-key", FAKE_ACP_MODE: "hang", FAKE_ACP_RPC_APPEND_FILE: acpRpcLog }, config: { cli: FAKE_ACP, fullAuto: true } },
          // reports tokens (10 in, 5 out) but no price, like every engine but Claude
          acpHappy: { driver: "geminiAgent", environment: { FAKE_ACP_MODE: "interleave", GEMINI_API_KEY: "gemini-test-key" }, config: { cli: FAKE_ACP, fullAuto: true } },
          codexRace: {
            driver: "codex",
            environment: { FAKE_CODEX_MODE: "question", FAKE_CODEX_ASK_HOLD: "1", FAKE_CODEX_STEER_ERROR_FILE: codexSteerGate },
            config: { cli: FAKE_CODEX },
          },
        },
      }),
    );
    child = spawn(process.execPath, [join(SERVER_DIR, "index.ts")], {
      cwd: join(SERVER_DIR, ".."),
      env: { ...(process.env.PATH ? { PATH: process.env.PATH } : {}), HOME: home, USERPROFILE: home, SAGAX_LOCAL_VM_TEST_NAMESPACE: process.env.SAGAX_LOCAL_VM_TEST_NAMESPACE ?? "", SAGAX_PORT: String(PORT) },
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stderr!.on("data", (c) => (stderr += c));
    const deadline = Date.now() + 20_000;
    for (;;) {
      try {
        if ((await fetch(`${BASE}/api/health`)).ok) break;
      } catch {
        /* not up yet */
      }
      if (Date.now() > deadline) throw new Error(`server never came up. stderr:\n${stderr}`);
      if (child.exitCode !== null) throw new Error(`server exited ${child.exitCode}. stderr:\n${stderr}`);
      await new Promise((r) => setTimeout(r, 150));
    }
  }, 30_000);

  afterAll(async () => {
    child?.kill("SIGTERM");
    await new Promise<void>((resolve) => {
      if (!child || child.exitCode !== null) return resolve();
      child.on("close", () => resolve());
      setTimeout(() => (child.kill("SIGKILL"), resolve()), 5_000).unref?.();
    });
    rmSync(home, { recursive: true, force: true });
  });

  it("books an engine that reports tokens but no price at an estimate, and an unlisted model as unpriced", async () => {
    const listed = await newBot("acpHappy", "gemini-2.5-pro");
    expect((await api("POST", `/api/bots/${listed.id}/messages`, { text: "priced from the list" })).status).toBe(202);
    await waitFor(() => ledger(listed.id).length === 1, "the listed model's turn to be booked");
    const row = ledger(listed.id)[0];
    expect(row).toMatchObject({ driverKind: "geminiAgent", model: "gemini-2.5-pro", input: 10, output: 5, costSource: "estimated" });
    // Gemini 2.5 Pro's short-context list price: $1.25 in, $10 out per million tokens
    expect(row.costUsd).toBeCloseTo((10 * 1.25 + 5 * 10) / 1_000_000, 12);

    const unlisted = await newBot("acpHappy", "fake-model");
    expect((await api("POST", `/api/bots/${unlisted.id}/messages`, { text: "no known price" })).status).toBe(202);
    await waitFor(() => ledger(unlisted.id).length === 1, "the unlisted model's turn to be booked");
    expect(ledger(unlisted.id)[0].costUsd).toBeNull();
    expect(ledger(unlisted.id)[0]).not.toHaveProperty("costSource");

    const usage = (await api("GET", "/api/usage?groupBy=bot")).body;
    const byBot = (id: string) => usage.groups.find((g: any) => g.key === `bot:${id}`);
    expect(byBot(listed.id)).toMatchObject({ unpriced: 0 });
    expect(byBot(listed.id).estimatedUsd).toBeCloseTo(row.costUsd, 12);
    expect(byBot(unlisted.id)).toMatchObject({ costUsd: null, estimatedUsd: null, unpriced: 1 });
    await waitFor(async () => (await getBot(unlisted.id)).busy === false, "the bots to go idle");
  }, 40_000);

  it("a queued message leaves the running turn with its starter, and its own turn is booked to its sender", async () => {
    const bot = await newBot("acp", "fake-model");
    const prompts = acpPrompts();
    expect((await api("POST", `/api/bots/${bot.id}/messages`, { text: "owner's work" })).status).toBe(202);
    await waitFor(async () => (await getBot(bot.id)).busy === true, "the owner's turn to start");
    await waitFor(() => acpPrompts() > prompts, "the owner's prompt to reach the engine");
    const asPaired = await asPerson();
    // "after": the words wait for the running turn (a plain send would pause
    // it at a safe step, #1489); the booking under test needs the wait
    const queued = await asPaired("POST", `/api/bots/${bot.id}/messages`, { text: "person's follow-up", busyMode: "after" });
    expect(queued.body.queued).toBe(true);

    await api("POST", `/api/bots/${bot.id}/interrupt`);
    await waitFor(() => ledger(bot.id).length === 1, "the owner's turn to be booked");
    expect(ledger(bot.id)[0].trigger).toEqual(owner);

    await waitFor(async () => (await getBot(bot.id)).messages.some((m: any) => m.text === "person's follow-up"), "the queued turn to start");
    // same race as the owner's turn: the follow-up is recorded before its
    // prompt reaches the engine, and an interrupt in that gap stops nothing
    await waitFor(() => acpPrompts() > prompts + 1, "the queued prompt to reach the engine");
    await api("POST", `/api/bots/${bot.id}/interrupt`);
    await waitFor(() => ledger(bot.id).length === 2, "the queued turn to be booked");
    expect(ledger(bot.id)[1].trigger).toEqual(person);
    await waitFor(async () => (await getBot(bot.id)).busy === false, "the bot to go idle");
  }, 40_000);

  it("words steered into a running turn do not re-book it", async () => {
    rmSync(finishGate, { force: true });
    const bot = await newBot("claudeSlow", "claude-fake");
    expect((await api("POST", `/api/bots/${bot.id}/messages`, { text: "first" })).status).toBe(202);
    await waitFor(async () => (await getBot(bot.id)).messages.some((m: any) => m.kind === "activity"), "the tool chip");
    const asPaired = await asPerson();
    let steered: Reply;
    try {
      steered = await asPaired("POST", `/api/bots/${bot.id}/messages`, { text: "and also this" });
    } finally {
      writeFileSync(finishGate, "finish");
    }
    expect(steered.body.steered).toBe(true);
    await waitFor(() => ledger(bot.id).length === 1, "the steered turn to be booked");
    expect(ledger(bot.id)[0]).toMatchObject({ trigger: owner, costUsd: 0.01, costSource: "reported" });
  }, 40_000);

  it("books each Claude turn at its own cost when the next turn resumes the session in a new process", async () => {
    // The fake exits after each turn. Only --resume restores the first
    // turn's cost in the second process.
    const bot = await newBot("claudeResumed", "claude-fake");
    expect((await api("POST", `/api/bots/${bot.id}/messages`, { text: "first turn" })).status).toBe(202);
    // A saturated CI shard can take well over the 30 s default to relaunch the
    // CLI and book a turn (#10186): give each step its own generous budget.
    await waitFor(() => ledger(bot.id).length >= 1, "the first turn to be booked", 60_000);
    await waitFor(async () => (await getBot(bot.id)).busy === false, "the first turn to settle", 60_000);
    expect((await api("POST", `/api/bots/${bot.id}/messages`, { text: "second turn" })).status).toBe(202);
    await waitFor(() => ledger(bot.id).length >= 2, "the second turn to be booked", 60_000);
    await waitFor(async () => (await getBot(bot.id)).busy === false, "the second turn to settle", 60_000);
    const launches = readFileSync(join(costState, "launches.jsonl"), "utf8").trim().split("\n");
    expect(launches).toHaveLength(2);
    const [session] = readdirSync(costState).filter((name) => name.endsWith(".json"));
    expect(JSON.parse(readFileSync(join(costState, session!), "utf8")).total).toBe(0.02);
    expect(ledger(bot.id).map((row) => [row.costUsd, row.costSource])).toEqual([[0.01, "reported"], [0.01, "reported"]]);
  }, 150_000);

  it("pressing Steer on a queued message does not re-book the running turn", async () => {
    writeFileSync(codexSteerGate, "refuse live steers until the test clears this gate");
    const model = (await api("GET", "/api/instances")).body.instances.find((i: any) => i.instanceId === "codexRace").models.default;
    const bot = await newBot("codexRace", model);
    expect((await api("POST", `/api/bots/${bot.id}/messages`, { text: "owner's codex turn" })).status).toBe(202);
    // a live card (requestId): the new bot's intro card is not one
    await waitFor(async () => (await getBot(bot.id)).messages.some((m: any) => m.card?.requestId && !m.card.answered), "the question card");
    const asPaired = await asPerson();
    // "after" keeps the words in the queue (#1489) until Steer is pressed
    const queued = await asPaired("POST", `/api/bots/${bot.id}/messages`, { text: "steer these words", busyMode: "after" });
    expect(queued.body.queued).toBe(true);
    rmSync(codexSteerGate, { force: true });
    const steered = await asPaired("POST", `/api/bots/${bot.id}/queue/${queued.body.queueId}/steer`, { threadId: bot.threadId });
    expect(steered.body.steered).toBe(true);

    await api("POST", `/api/bots/${bot.id}/interrupt`);
    await waitFor(() => ledger(bot.id).length === 1, "the steered codex turn to be booked");
    expect(ledger(bot.id)[0].trigger).toEqual(owner);
  }, 40_000);

  it("a room's queued message leaves the running room turn with its starter", async () => {
    const bot = await newBot("acp", "fake-model");
    const prompts = acpPrompts();
    const room = (await api("POST", "/api/groups", {
      name: "Attribution room",
      memberIds: [bot.id],
      setup: { bulletin: "", defaultResponder: { kind: "member", botId: bot.id } },
    })).body.group;
    const working = async () => (await api("GET", "/api/bots?messages=30")).body.groups.find((g: any) => g.id === room.id);
    expect((await api("POST", `/api/groups/${room.id}/messages`, { text: "owner's room turn" })).status).toBe(202);
    await waitFor(async () => (await working())?.busyBotId === bot.id, "the room turn to start");
    await waitFor(() => acpPrompts() > prompts, "the room prompt to reach the engine");
    const asPaired = await asPerson();
    expect((await asPaired("POST", `/api/groups/${room.id}/messages`, { text: "person's room follow-up" })).body.queued).toBe(true);

    await api("POST", `/api/groups/${room.id}/interrupt`, {});
    await waitFor(() => ledger(bot.id).length >= 1, "the owner's room turn to be booked");
    expect(ledger(bot.id)[0].trigger).toEqual(owner);
    await waitFor(async () => (await working())?.messages.some((m: any) => m.text === "person's room follow-up"), "the queued room turn to start");
    await waitFor(async () => (await working())?.busyBotId === bot.id, "the queued room turn to run");
    await api("POST", `/api/groups/${room.id}/interrupt`, {});
    await waitFor(() => ledger(bot.id).length >= 2, "the queued room turn to be booked");
    expect(ledger(bot.id)[1].trigger).toEqual(person);
  }, 40_000);

  it("a guarded relay books the turn to the person it names; without one it is this machine's", async () => {
    const health = await api("GET", "/api/health");
    expect(health.body.capabilities.guardedOnBehalfOf).toBe(1);
    const bot = await newBot("claude", "claude-fake");
    const send = async (sendId: string, extra: Record<string, unknown> = {}) => {
      const page = await api("GET", `/api/threads/${bot.threadId}/messages?limit=0`);
      return api("POST", `/api/bots/${bot.id}/messages/guarded`, {
        threadId: bot.threadId, sendId, text: `guarded ${sendId}`, expectedActiveLeafId: page.body.activeLeafId, ...extra,
      });
    };
    const refused = await send("guarded-send-invalid-0001", { onBehalfOf: {} });
    expect(refused.status).toBe(400);
    expect(refused.body.error).toBe("onBehalfOf must name the person with an email address, a name, or both");

    // #8010: the unfinished-turn guard now continues an automated turn that
    // ended silent after its tools, so one guarded send can book its
    // continuation too. The invariant is the attribution: each send books to
    // the person it names (or to this machine), whichever rows its turn adds.
    const bookedFor = (row: any) => row.trigger?.kind === "user"
      ? row.trigger.email === "ada@example.test" : row.trigger?.kind === "owner";
    expect((await send("guarded-send-relayed-0001", { onBehalfOf: { email: " Ada@Example.test ", name: "Ada Lovelace" } })).status).toBe(202);
    await waitFor(() => ledger(bot.id).some(bookedFor), "the relayed turn to be booked");
    expect(ledger(bot.id)[0].trigger).toEqual({ kind: "user", email: "ada@example.test", label: "Ada Lovelace" });
    await waitFor(async () => (await getBot(bot.id)).busy === false, "the relayed turn to settle");

    expect((await send("guarded-send-owner-00001")).status).toBe(202);
    await waitFor(() => ledger(bot.id).some((row) => row.trigger?.kind === "owner"), "the plain guarded turn to be booked");
    expect(ledger(bot.id).find((row) => row.trigger?.kind === "owner")?.trigger).toEqual(owner);
    await waitFor(async () => (await getBot(bot.id)).busy === false, "the plain guarded turn to settle");

    // The route stays admin-only: a member's session cannot name someone else.
    const member = await asPerson(["client"]);
    const page = await api("GET", `/api/threads/${bot.threadId}/messages?limit=0`);
    const memberTry = await member("POST", `/api/bots/${bot.id}/messages/guarded`, {
      threadId: bot.threadId, sendId: "guarded-send-member-0001", text: "as someone else", expectedActiveLeafId: page.body.activeLeafId,
      onBehalfOf: { email: "boss@example.test" },
    });
    expect(memberTry.status).toBe(403);
    // no booking names the member's target: only the two sends' rows (and,
    // per #8010, their guard continuations) are in the ledger
    expect(ledger(bot.id).every((row) => row.trigger?.kind === "owner" || row.trigger?.email === "ada@example.test")).toBe(true);
  }, 40_000);
});

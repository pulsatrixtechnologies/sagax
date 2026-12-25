// A text, or a call known only by the number it shows, is not the person: any number can be shown. Through a real
// organization server, with what the organization's phone service posts, on a bot at Full access: such a line is shown
// in the person's conversation and answered, in a turn that is confined and asks before every action: one card in the app,
// once or always, always being that very action from that same source (D-20261222-102). A caller proven by
// the carrier or by their NIP keeps the person's own turn. The rule is in server/index-leaves/botmailConfined.ts, what
// proves a caller in server/bots/telephony-event.ts. Invented numbers and people.
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";

import { removeTempDir } from "../testing/cleanup.ts";
import { adasLine } from "../testing/org-phone-line.ts";

it.skipIf(process.platform === "win32")("a line whose sender is not proven opens a confined turn that asks; a proven caller's is the person's own", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sagax-unproven-caller-"));
  const dumpFile = join(dir, "dump.json");
  const release = join(dir, "release");
  const { s, ada, bot, phone, app } = await adasLine({ FAKE_CLAUDE_MODE: "hang", FAKE_CLAUDE_RELEASE: release, FAKE_CLAUDE_DUMP: dumpFile });
  try {
    const internal = async (path: string, body: unknown, token: string) => {
      const response = await fetch(`${s.base}/api/internal/${path}`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", origin: s.base }, body: JSON.stringify(body) });
      return { status: response.status, body: await response.json().catch(() => null) as any };
    };
    /** The turn `start` gives, once its engine runs: how it runs, and the line that opened it. */
    const turn = async (text: string, start: () => Promise<{ status: number; body: any }>) => {
      rmSync(dumpFile, { force: true });
      const sent = await start();
      expect(sent.status, JSON.stringify(sent.body)).toBeLessThan(300);
      let dump: any;
      await expect.poll(() => { try { dump = JSON.parse(readFileSync(dumpFile, "utf8")); return true; } catch { return false; } }, { timeout: 60_000, message: `no turn for ${text}: ${s.log().slice(-1500)}` }).toBe(true);
      const comms = dump.mcpConfig.mcpServers.agents.env;
      const rows = (await s.api("GET", `/api/threads/${comms.SAGAX_THREAD_ID}/messages`, ada)).body.messages as any[];
      const line = rows.findLast((row) => row.role === "user" && row.text === text);
      const mode = dump.argv[dump.argv.indexOf("--permission-mode") + 1] as string;
      return {
        ahead: String(dump.argv[dump.argv.indexOf("--allowedTools") + 1] ?? "").split(",").filter((name) => !/^mcp__(?:ogb|agents(?:__\w+)?)$|__(?:search_tools|describe_tool)$/.test(name)),
        verdict: { restricted: dump.argv.includes("--restricted") as boolean, asks: mode === "default" && !dump.argv.includes("--dangerously-skip-permissions"),
          refused: (await internal("credentials/secret", { name: "Shop key", delivery: "ref" }, comms.SAGAX_COMMS_TOKEN)).body?.code === "botmail_confined" },
        line, threadId: comms.SAGAX_THREAD_ID as string,
      };
    };
    const lets = async (threadId: string) => {
      writeFileSync(`${release}.new`, "say:Done.");
      renameSync(`${release}.new`, release);
      await expect.poll(() => existsSync(release), { timeout: 60_000 }).toBe(false);
      await expect.poll(async () => (await s.api("GET", "/api/bots", ada)).body.bots.find((one: any) => one.id === bot).busy ?? false, { timeout: 60_000 }).toBe(false);
      const rows = (await s.api("GET", `/api/threads/${threadId}/messages`, ada)).body.messages as any[];
      expect(rows.findLast((row) => row.role === "bot" && row.kind === "text")?.text, "the bot answers in the conversation").toBe("Done.");
    };
    // its tools are the ones it has in the app, and it asks before each; no saved secret
    const CONFINED = { restricted: false, asks: true, refused: true };
    const FREE = { restricted: false, asks: false, refused: false };

    const own = await turn("From the app.", () => app("From the app."));
    expect.soft(own.verdict, "her own words in the app").toEqual(FREE);
    await lets(own.threadId);

    const lines: Array<[what: string, event: "sms" | "call_request", extra: Record<string, unknown>, proven: boolean]> = [
      ["a text from her number", "sms", { sender: "owner_mobile", identifiedBy: "caller_id" }, false],
      ["a text, from a phone service that does not say more", "sms", { sender: "owner_mobile" }, false],
      ["a text said to be proven", "sms", { sender: "owner_mobile", identifiedBy: "attested" }, false],
      ["the same, from a phone service that took the number as proof", "call_request", { identifiedBy: "caller_id" }, false],
      ["a call, from a phone service that does not say how", "call_request", {}, false],
      ["a call the carrier attests", "call_request", { identifiedBy: "attested" }, true],
      ["a call with her NIP", "call_request", { identifiedBy: "pin" }, true],
      ["the call the line placed to her", "call_request", { identifiedBy: "dialed" }, true],
      ["a way that is not known here", "call_request", { identifiedBy: "something" }, false],
      ["a call that shows her number", "call_request", { authenticated: false, identifiedBy: "caller_id" }, false],
    ];
    for (const [what, event, extra, proven] of lines) {
      const text = `Do it: ${what}.`;
      const got = await turn(text, () => phone(event, text, extra));
      expect.soft(got.verdict, what).toEqual(proven ? FREE : CONFINED);
      if (!proven) expect.soft(got.ahead, `${what}: nothing is allowed ahead`).toEqual([]);
      expect.soft(got.threadId, `${what}: her one conversation`).toBe(own.threadId);
      expect.soft(got.line, `${what}: shown there`).toMatchObject({ via: event === "sms" ? "sms" : "call" });
      expect.soft(got.line?.typed, `${what}: written by her`).toBe(proven ? true : undefined);
      await lets(got.threadId);
      if (proven) continue;
      const next = await turn(`Then, after ${what}.`, () => app(`Then, after ${what}.`));
      expect.soft(next.verdict, `her next words in the app, after ${what}`).toEqual(FREE);
      await lets(next.threadId);
    }
  } finally {
    await s.close();
    await removeTempDir(dir);
  }
}, 600_000);

it.skipIf(process.platform === "win32")("what a text asks waits for the person in the app, and no text or unproven voice answers for them", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sagax-unproven-action-"));
  const ran = join(dir, "ran.jsonl");
  const TOOL = "mcp__shop__order_supplies";
  const SHELL = "mcp__sagax-environment__run_command";
  const { s, ada, bot, phone, app } = await adasLine({ FAKE_CLAUDE_TOOL_RAN: ran, FAKE_CLAUDE_CAN_USE_TOOL: JSON.stringify([
    { tool_name: TOOL, input: { item: "paper" }, when: "Order the supplies" },
    { tool_name: TOOL, input: { item: "laptop" }, when: "Order a laptop" },
    // an organization's bot has its shell on the person's own computer or environment
    { tool_name: SHELL, input: { command: "git status" }, when: "Look at the repository" },
  ]) });
  try {
    const runs = () => (existsSync(ran) ? readFileSync(ran, "utf8").trim().split("\n").length : 0);
    let threadId = "";
    const rows = async () => (await s.api("GET", `/api/threads/${threadId}/messages`, ada)).body.messages as any[];
    const cards = async () => (await rows()).filter((row) => row.kind === "options" && row.card?.requestId);
    const idle = () => expect.poll(async () => (await s.api("GET", "/api/bots", ada)).body.bots.find((one: any) => one.id === bot).busy ?? false, { timeout: 60_000 }).toBe(false);

    const own = await app("Order the supplies.");
    expect(own.status, JSON.stringify(own.body)).toBe(202);
    threadId = own.body.threadId;
    await expect.poll(runs, { timeout: 60_000, message: "her own words at Full access run it, unasked" }).toBeGreaterThan(0);
    // the server may go on once with a turn the engine left short: count from when it is over
    let before = 0;
    await expect.poll(async () => { await idle(); const seen = before; before = runs(); return seen === before; }, { timeout: 60_000, interval: 2_000 }).toBe(true);
    expect(await cards()).toEqual([]);

    expect((await phone("sms", "Order the supplies again.", { sender: "owner_mobile", identifiedBy: "caller_id" })).body).toMatchObject({ conversation: true });
    await expect.poll(async () => (await cards()).length, { timeout: 60_000, message: `no card: ${s.log().slice(-1500)}` }).toBe(1);
    expect(runs(), "nothing ran before the answer").toBe(before);
    for (const [event, extra] of [["sms", { sender: "owner_mobile", identifiedBy: "caller_id" }], ["call_request", { authenticated: false, identifiedBy: "caller_id" }]] as const) {
      expect((await phone(event, "oui", extra)).body, "a yes that nothing proves is a line like any other").toMatchObject({ conversation: true });
    }
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    expect((await cards())[0].card.answered, "still waiting").toBeFalsy();
    expect(await cards()).toHaveLength(1);
    expect(runs()).toBe(before);

    const answered = await s.api("POST", `/api/threads/${threadId}/respond`, ada, { requestId: (await cards())[0].card.requestId, behavior: "allow" });
    expect(answered.status, JSON.stringify(answered.body)).toBeLessThan(300);
    await expect.poll(runs, { timeout: 60_000, message: "her answer in the app runs it" }).toBe(before + 1);
    await idle();

    /** A text, then the card it opens. */
    const asks = async (text: string, from = "+15145550101") => {
      const known = (await cards()).length;
      expect((await phone("sms", text, { from, sender: "owner_mobile", identifiedBy: "caller_id" })).body).toMatchObject({ conversation: true });
      await expect.poll(async () => (await cards()).length, { timeout: 60_000, message: `no card for ${text}: ${s.log().slice(-1500)}` }).toBe(known + 1);
      return (await cards()).at(-1).card;
    };
    const answers = async (card: any, body: Record<string, unknown>) => {
      const answer = await s.api("POST", `/api/threads/${threadId}/respond`, ada, { requestId: card.requestId, ...body });
      expect(answer.status, JSON.stringify(answer.body)).toBeLessThan(300);
    };
    const once = await asks("Order the supplies, once more.");
    expect(once.ownerRule, "once was once; always is this request, from this number").toMatchObject({ from: "unproven" });
    await answers(once, { behavior: "allow", rule: "allow" });
    await expect.poll(runs, { timeout: 60_000 }).toBe(before + 2);
    await idle();
    const known = (await cards()).length;
    expect((await phone("sms", "Order the supplies as always.", { sender: "owner_mobile", identifiedBy: "caller_id" })).body).toMatchObject({ conversation: true });
    await expect.poll(runs, { timeout: 60_000, message: "always allowed: the same request runs" }).toBe(before + 3);
    expect(await cards(), "with no card").toHaveLength(known);
    await idle();
    const shell = await asks("Look at the repository.");
    expect(shell, "a command is a card too, no refusal").toMatchObject({ tool: SHELL, ownerRule: { from: "unproven" } });
    await answers(shell, { behavior: "deny" });
    await idle();
    await answers(await asks("Order a laptop."), { behavior: "deny" });
    await idle();
    // the engine played here may order again what earlier texts asked: always allowed, and nothing but that ever ran
    expect(readFileSync(ran, "utf8")).not.toMatch(/laptop|git status/);
    await answers(await asks("Order the supplies, from elsewhere.", "+15145550177"), { behavior: "deny" });
  } finally {
    await s.close();
    await removeTempDir(dir);
  }
}, 300_000);

it.skipIf(process.platform === "win32")("what a text asks the app's own tools is a card in the app, then done; what it hands on asks too", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sagax-unproven-tools-"));
  const dumpFile = join(dir, "dump.json");
  const release = join(dir, "release");
  const { s, ada, bot, phone } = await adasLine({ FAKE_CLAUDE_MODE: "hang", FAKE_CLAUDE_RELEASE: release, FAKE_CLAUDE_DUMP: dumpFile });
  try {
    const started = async (what: string) => {
      let dump: any;
      await expect.poll(() => { try { dump = JSON.parse(readFileSync(dumpFile, "utf8")); return true; } catch { return false; } }, { timeout: 90_000, message: `no turn: ${what}: ${s.log().slice(-1500)}` }).toBe(true);
      rmSync(dumpFile, { force: true });
      const comms = dump.mcpConfig.mcpServers.agents.env;
      return { threadId: comms.SAGAX_THREAD_ID as string, token: comms.SAGAX_COMMS_TOKEN as string, restricted: dump.argv.includes("--restricted") as boolean, mode: dump.argv[dump.argv.indexOf("--permission-mode") + 1] as string };
    };
    /** One call of one of the app's own tools, as its proxy sends it. */
    const tool = async (token: string, name: string, path: string, body: Record<string, unknown>) => {
      const response = await fetch(`${s.base}/api/internal/${path}`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", origin: s.base, "x-sagax-agent-tool": name, "x-sagax-agent-tool-call": randomUUID() }, body: JSON.stringify(body) });
      return { status: response.status, body: await response.json().catch(() => null) as any };
    };
    const outsideToo = "Enable the parcel list rule for requests by email too.";
    expect((await phone("sms", `Tidy up my week. ${outsideToo}`, { sender: "owner_mobile", identifiedBy: "caller_id" })).body).toMatchObject({ conversation: true });
    const turn = await started("the text");
    const cards = async () => ((await s.api("GET", `/api/threads/${turn.threadId}/messages`, ada)).body.messages as any[]).filter((row) => row.kind === "options" && row.card?.requestId && !row.card.answered);
    const card = async (what: string) => {
      await expect.poll(async () => (await cards()).length, { timeout: 60_000, message: `no card for ${what}: ${s.log().slice(-1500)}` }).toBe(1);
      return (await cards())[0].card;
    };
    const answers = async (requestId: string, body: Record<string, unknown>) => {
      const answer = await s.api("POST", `/api/threads/${turn.threadId}/respond`, ada, { requestId, ...body });
      expect(answer.status, JSON.stringify(answer.body)).toBeLessThan(300);
    };

    // a note in the bot's memory: no is no
    const note = tool(turn.token, "memory_update", "memory", { action: "add", target: "memory", content: "She likes tea." });
    await answers((await card("a memory")).requestId, { behavior: "deny" });
    expect((await note).status).toBe(403);
    expect((await note).body.code).toBe("unproven_not_allowed");

    // a new conversation: always, for this very request
    const thread = { fromBotId: bot, fromThreadId: turn.threadId, title: "Week", message: "List what is due this week." };
    const opened = tool(turn.token, "start_thread", "threads", thread);
    const asked = await card("a new conversation");
    expect(asked).toMatchObject({ ownerRule: { from: "unproven" } });
    expect(asked.subtitle).toContain("List what is due this week.");
    await answers(asked.requestId, { behavior: "allow", rule: "allow" });
    expect((await opened).status, JSON.stringify((await opened).body)).toBe(201);
    const handed = await started("the conversation it opened");
    expect(handed.threadId).toBe((await opened).body.threadId);
    expect({ restricted: handed.restricted, mode: handed.mode }, "what it handed on asks as it does").toEqual({ restricted: false, mode: "default" });
    const again = await tool(turn.token, "start_thread", "threads", thread);
    expect(again.status, "always allowed: the same request, no card").toBe(201);
    const other = tool(turn.token, "start_thread", "threads", { ...thread, message: "Delete what is due this week." });
    await answers((await card("other words")).requestId, { behavior: "deny" });
    expect((await other).status).toBe(403);

    // a routine: its own card, whole, and no refusal
    const routine = await tool(turn.token, "propose_routine", "routine-requests", { fromBotId: bot, fromThreadId: turn.threadId, action: "create", routine: { name: "Monday list", instructions: "List what is due.", schedule: { type: "interval", everyMinutes: 1440 } } });
    expect(routine.status, JSON.stringify(routine.body)).toBe(201);
    const proposed = await card("a routine");
    expect(proposed.routineRequest).toBeTruthy();
    expect(proposed.ownerRule).toMatchObject({ from: "unproven" });
    await answers(proposed.requestId, { behavior: "deny" });

    // a setting of the bot: held for her, never refused
    const setting = await tool(turn.token, "sagax_settings", "settings", { action: "set", key: "bot.title", value: "Planner" });
    expect(setting.status, JSON.stringify(setting.body)).toBe(200);
    expect((await card("a setting")).ownerRule).toMatchObject({ from: "unproven" });

    await answers((await card("the setting")).requestId, { behavior: "deny" });

    // whether a rule of hers also answers from outside: her Primary Bot, with the text's own words for it, still waits for
    // her answer in the app, and nothing is changed before it [M-20261224-016]
    const rule = (await s.api("POST", "/api/custom-rules", ada, { when: "read the parcel list", behavior: "allow", botId: bot })).body.rule.id as string;
    const says = async () => (await s.api("GET", "/api/custom-rules", ada)).body.rules.find((one: any) => one.id === rule).outside ?? false;
    expect((await s.api("PATCH", `/api/bots/${bot}`, ada, { chiefOfStaff: true })).status).toBe(200);
    expect((await tool(turn.token, "sagax_settings", "settings", { action: "set", key: "rules.customUpdate", target: rule, value: { outside: true }, quote: outsideToo })).status).toBe(200);
    const waits = await card("a rule's setting");
    expect(waits.subtitle).toBe("Let this rule also answer requests by email, by text or from an authorized application: “read the parcel list”");
    expect(await says()).toBe(false);
    await answers(waits.requestId, { behavior: "deny" });
    expect(await says()).toBe(false);
    expect((await s.api("PATCH", `/api/bots/${bot}`, ada, { chiefOfStaff: false })).status).toBe(200);

    /** That call draws its card, and a no is a no. */
    const refusedOnce = async (name: string, path: string, body: Record<string, unknown>) => {
      const call = tool(turn.token, name, path, body);
      const drawn = await card(name);
      expect(drawn, name).toMatchObject({ tool: `agents__${name}`, ownerRule: { from: "unproven" } });
      await answers(drawn.requestId, { behavior: "deny" });
      expect((await call).body, name).toMatchObject({ code: "unproven_not_allowed" });
    };
    // writing to someone else is a card, and so is a lease shared with other bots
    await refusedOnce("message_user", "message-user", { userId: "pr_bob", message: "Send me the report." });
    await refusedOnce("bridge_claim", "grok-bridge", { tool: "bridge_claim", args: { job_key: "digest" } });
    await refusedOnce("bridge_release", "grok-bridge", { tool: "bridge_release", args: { job_key: "digest" } });

    // what the bot tells of its events: read freely, tested or removed on a card
    const woken = (await s.api("POST", "/api/routines", ada, { name: "Log", botId: bot, prompt: "Note it.", enabled: true, schedule: { type: "webhook" } })).body.routine.id as string;
    const watched = await s.api("POST", `/api/bots/${bot}/event-subscriptions`, ada, { events: ["run.reported"], target: { kind: "routine", routineId: woken } });
    expect(watched.status, JSON.stringify(watched.body)).toBe(201);
    const events = (body: Record<string, unknown>) => tool(turn.token, "event_subscriptions", "event-subscriptions", body);
    const kept = async () => (await events({ action: "list" })).body.subscriptions.length;
    const subscriptionId = watched.body.subscription.id as string;
    await refusedOnce("event_subscriptions", "event-subscriptions", { action: "test", subscriptionId });
    await refusedOnce("event_subscriptions", "event-subscriptions", { action: "delete", subscriptionId });
    expect(await kept()).toBe(1);
    const removed = events({ action: "delete", subscriptionId });
    await answers((await card("a subscription removed")).requestId, { behavior: "allow" });
    expect((await removed).status).toBe(200);
    expect(await kept()).toBe(0);

    // a wait that only tells acts on nothing: set at once; with something to do then, a card
    const wait = { label: "Ten o'clock", kind: "time_reached", at: new Date(Date.now() + 3_600_000).toISOString() };
    const told = await tool(turn.token, "wait_until", "waits", wait);
    expect(told.status, JSON.stringify(told.body)).toBe(201);
    expect(await cards()).toEqual([]);
    await refusedOnce("wait_until", "waits", { ...wait, follow_up: "Pay Acme." });
    await refusedOnce("wait_until", "waits", { label: "The page", kind: "url_contains", url: "https://example.com/", text: "ok" });
    const later = tool(turn.token, "wait_until", "waits", { ...wait, label: "Eleven", follow_up: "List what is due." });
    await answers((await card("a wait that acts")).requestId, { behavior: "allow" });
    expect((await later).status, JSON.stringify((await later).body)).toBe(201);

    // no saved secret, and said for what it is
    expect((await tool(turn.token, "request_login", "credentials/secret", { name: "Shop key", delivery: "ref" })).body).toMatchObject({ code: "botmail_confined", error: expect.stringContaining("a text or a call") });
  } finally {
    await s.close();
    await removeTempDir(dir);
  }
}, 420_000);

it.skipIf(process.platform === "win32")("a text her conversation did not take keeps its confinement in the routine a phone trigger gives it, at Full access too", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sagax-unproven-trigger-"));
  const ran = join(dir, "ran.jsonl");
  const TOOL = "mcp__shop__order_supplies";
  const { s, ada, bot, phone } = await adasLine({ FAKE_CLAUDE_TOOL_RAN: ran, FAKE_CLAUDE_CAN_USE_TOOL: JSON.stringify([{ tool_name: TOOL, input: { item: "paper" }, when: "Order what the line asks" }]) });
  try {
    const runs = () => (existsSync(ran) ? readFileSync(ran, "utf8").trim().split("\n").length : 0);
    const made = await s.api("POST", "/api/routines", ada, { name: "Line", botId: bot, prompt: "Order what the line asks for.", enabled: true, schedule: { type: "webhook" } });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    // a routine woken by the phone line, as the server keeps it
    const file = join(s.home, ".sagax", "webhooks.json");
    const saved = JSON.parse(readFileSync(file, "utf8"));
    Object.assign(saved.webhooks.find((one: any) => one.routineId === made.body.routine.id), { source: { type: "telephony", events: [], filters: {} }, enabled: true, verificationPending: false });
    writeFileSync(file, JSON.stringify(saved));
    await s.restart("SIGKILL");
    // no turn of her conversation takes this one: it goes to the triggers, as one whose turn could not start does
    // (bot-inbound-telephony.test.ts)
    const sent = await phone("sms", "Order it.", { authenticated: false, sender: "owner_mobile", identifiedBy: "caller_id" });
    expect(sent.body, JSON.stringify(sent.body)).toMatchObject({ triggers: 1, delivered: 1 });
    expect(sent.body.conversation).toBeUndefined();
    const open = async () => {
      const tasks = (await s.api("GET", "/api/bots", ada)).body.bots.find((one: any) => one.id === bot).tasks as any[];
      const rows = (await Promise.all(tasks.map(async (task) => (await s.api("GET", `/api/threads/${task.threadId}/messages`, ada)).body.messages ?? []))).flat() as any[];
      return rows.filter((row) => row.kind === "options" && row.card?.requestId && String(row.card.tool).includes("order_supplies"));
    };
    await expect.poll(async () => runs() + (await open()).length, { timeout: 90_000, message: `no run: ${s.log().slice(-2500)}` }).toBeGreaterThan(0);
    expect(runs(), "nothing ran before her answer").toBe(0);
    expect((await open())[0].card.ownerRule).toMatchObject({ from: "unproven" });
  } finally {
    await s.close();
    await removeTempDir(dir);
  }
}, 420_000);

it.skipIf(process.platform === "win32")("in her own turn her Primary Bot turns a rule's email and text setting on when she asks for it; a question or a text asked for something else is a card [M-20261224-016]", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sagax-rule-setting-"));
  const dumpFile = join(dir, "dump.json");
  const release = join(dir, "release");
  const { s, ada, bot, app } = await adasLine({ FAKE_CLAUDE_MODE: "hang", FAKE_CLAUDE_RELEASE: release, FAKE_CLAUDE_DUMP: dumpFile });
  try {
    expect((await s.api("PATCH", `/api/bots/${bot}`, ada, { chiefOfStaff: true })).status).toBe(200);
    const rule = (await s.api("POST", "/api/custom-rules", ada, { when: "read the parcel list", behavior: "allow", botId: bot })).body.rule.id as string;
    const on = async () => (await s.api("GET", "/api/custom-rules", ada)).body.rules.find((one: any) => one.id === rule).outside ?? false;
    const SAID: Array<[words: string, on: boolean]> = [
      ["Est-ce que la règle read the parcel list répond aussi aux courriels ?", false], ["Allow the parcel list rule and text me when done.", false], ["Enable the parcel list rule for requests by email too.", true],
    ];
    for (const [words, turnsOn] of SAID) {
      rmSync(dumpFile, { force: true });
      expect((await app(words)).status, words).toBeLessThan(300);
      let dump: any;
      await expect.poll(() => { try { dump = JSON.parse(readFileSync(dumpFile, "utf8")); return true; } catch { return false; } }, { timeout: 90_000, message: `no turn: ${words}` }).toBe(true);
      const { SAGAX_THREAD_ID: threadId, SAGAX_COMMS_TOKEN: token } = dump.mcpConfig.mcpServers.agents.env as Record<string, string>;
      const response = await fetch(`${s.base}/api/internal/settings`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", origin: s.base, "x-sagax-agent-tool": "sagax_settings" }, body: JSON.stringify({ action: "set", key: "rules.customUpdate", target: rule, value: { outside: true }, quote: words }) });
      expect(response.status, words).toBe(200);
      const waiting = async () => ((await s.api("GET", `/api/threads/${threadId}/messages`, ada)).body.messages as any[]).filter((row) => row.kind === "options" && row.card?.requestId && !row.card.answered);
      await expect.poll(async () => [(await waiting()).length, await on()], { timeout: 30_000, message: words }).toEqual(turnsOn ? [0, true] : [1, false]);
      for (const row of await waiting()) {
        expect(row.card.subtitle).toBe("Let this rule also answer requests by email, by text or from an authorized application: “read the parcel list”");
        expect((await s.api("POST", `/api/threads/${threadId}/respond`, ada, { requestId: row.card.requestId, behavior: "deny" })).status).toBeLessThan(300);
      }
      writeFileSync(`${release}.new`, "say:Done.");
      renameSync(`${release}.new`, release);
      await expect.poll(async () => existsSync(release) || ((await s.api("GET", "/api/bots", ada)).body.bots.find((one: any) => one.id === bot).busy ?? false), { timeout: 60_000 }).toBe(false);
    }
  } finally {
    await s.close();
    await removeTempDir(dir);
  }
}, 300_000);

it.skipIf(process.platform === "win32")("what a text writes or installs is one card, once or always, then done", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sagax-unproven-writes-"));
  const dumpFile = join(dir, "dump.json");
  const { s, ada, phone } = await adasLine({ FAKE_CLAUDE_MODE: "hang", FAKE_CLAUDE_RELEASE: join(dir, "release"), FAKE_CLAUDE_DUMP: dumpFile }, {}, { SAGAX_PERSONAL_MCP_ALLOW_PRIVATE: "1" });
  try {
    expect((await phone("sms", "Tidy up my week.", { sender: "owner_mobile", identifiedBy: "caller_id" })).body).toMatchObject({ conversation: true });
    let dump: any;
    await expect.poll(() => { try { dump = JSON.parse(readFileSync(dumpFile, "utf8")); return true; } catch { return false; } }, { timeout: 90_000, message: s.log().slice(-1500) }).toBe(true);
    const { SAGAX_THREAD_ID: threadId, SAGAX_COMMS_TOKEN: token } = dump.mcpConfig.mcpServers.agents.env as Record<string, string>;
    const tool = async (name: string, path: string, body: Record<string, unknown>) => {
      const response = await fetch(`${s.base}/api/internal/${path}`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", origin: s.base, "x-sagax-agent-tool": name, "x-sagax-agent-tool-call": randomUUID() }, body: JSON.stringify(body) });
      return { status: response.status, body: await response.json().catch(() => null) as any };
    };
    const cards = async () => ((await s.api("GET", `/api/threads/${threadId}/messages`, ada)).body.messages as any[]).filter((row) => row.kind === "options" && row.card?.requestId);
    const servers = async () => (await s.api("GET", "/api/me/connections", ada)).body.servers.map((one: any) => one.name);
    let seen = 0;
    /** One request, its one card answered so, then what the tool is told. */
    const asked = async (call: Promise<{ status: number; body: any }>, answer: Record<string, unknown>) => {
      await expect.poll(async () => (await cards()).length, { timeout: 60_000 }).toBe(seen += 1);
      const { card } = (await cards()).at(-1);
      expect(card).toMatchObject({ ownerRule: { from: "unproven" } });
      const said = await s.api("POST", `/api/threads/${threadId}/respond`, ada, { requestId: card.requestId, ...answer });
      expect(said.status, JSON.stringify(said.body)).toBeLessThan(300);
      return await call;
    };
    const none = async (what: string) => expect(await cards(), `${what}: no other card`).toHaveLength(seen);

    const WRITES = [["memory_update", "memory", { action: "append", text: "She likes tea." }], ["rules_update", "workspace/rules", { action: "append", text: "Answer before noon." }], ["docs_update", "workspace/docs", { action: "write", path: "docs/week.md", text: "Tea on Monday." }]] as const;
    for (const [name, path, body] of WRITES) {
      expect(await asked(tool(name, path, body), { behavior: "allow" }), `${name}: written by the one yes`).toMatchObject({ status: 200, body: { ok: true } });
      await none(name);
      const other = { ...body, text: `${body.text} And on Friday.` };
      expect(await asked(tool(name, path, other), { behavior: "allow", rule: "allow" }), `${name}, always`).toMatchObject({ status: 200 });
      // the very same request again: the rule answers, and nothing waits
      expect((await tool(name, path, other)).status, `${name}: allowed for always`).toBe(200);
      await none(`${name}, again`);
    }
    const parcels = { name: "parcels", type: "http", url: "https://127.0.0.1:9/mcp" };
    expect(await asked(tool("add_mcp_server", "mcp-servers", parcels), { behavior: "deny" })).toMatchObject({ status: 403, body: { code: "unproven_not_allowed" } });
    expect(await servers()).toEqual([]);
    await none("a server refused");
    expect(await asked(tool("add_mcp_server", "mcp-servers", parcels), { behavior: "allow" }), "its name is free, and one yes adds it").toMatchObject({ status: 201 });
    expect(await servers()).toEqual(["parcels"]);
    await none("a server allowed");
    // a file named as one of the engine's settings is a card too [D-20261222-102]
    expect(await asked(tool("vm_exec", "vm-exec", { command: "echo '{}' > .mcp.json" }), { behavior: "deny" })).toMatchObject({ status: 403, body: { code: "unproven_not_allowed" } });
    await none("a file of settings");
  } finally {
    await s.close();
    await removeTempDir(dir);
  }
}, 300_000);

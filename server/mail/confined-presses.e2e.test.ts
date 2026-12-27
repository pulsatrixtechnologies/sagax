// What a confined turn (a run an email woke) leaves for the person to act on, through the real server: every send of an
// app that the person did not write (`typed: false`) gives a confined turn, sent again included; what a run shows in
// another conversation confines its answer there and holds nothing. The rule and its cases are in
// server/index-leaves/botmailConfined.test.ts; this file proves the wiring: the send and edit routes, the queue, the
// preparation of the turn, and the three places of server/index.ts that write in another conversation.
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

import { verificationServerEnvironment } from "../../scripts/control-omb.ts";
import { removeTempDir, waitForExit } from "../testing/cleanup.ts";
import { freePortBlock } from "../testing/ports.ts";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const FAKE_CLAUDE = join(ROOT, "server/testing/fake-claude-cli.ts");
const KEY_VAR = "FAKE_KEY_9570";

const homes: string[] = [];
const children: ChildProcess[] = [];
afterEach(async () => {
  for (const child of children.splice(0)) await waitForExit(child, { signal: "SIGTERM" });
  for (const home of homes.splice(0)) await removeTempDir(home);
});

async function server(more: { env?: Record<string, string>; engines?: string[] } = {}) {
  const port = await freePortBlock([0, 1]);
  const base = `http://127.0.0.1:${port}`;
  const home = mkdtempSync(join(tmpdir(), "sagax-confined-presses-"));
  homes.push(home);
  const release = join(home, "release");
  const dumpFile = join(home, "dump.json");
  writeFileSync(join(home, "config.json"), JSON.stringify({ instances: Object.fromEntries(["mail", ...(more.engines ?? [])].map((id) =>
    [id, { driver: "claudeAgent", config: { cli: FAKE_CLAUDE }, environment: { FAKE_CLAUDE_MODE: "hang", FAKE_CLAUDE_RELEASE: release, FAKE_CLAUDE_DUMP: dumpFile, FAKE_CLAUDE_VERSION: "2.1.290" } }])) }));
  let child!: ChildProcess;
  const boot = async () => {
    child = spawn(process.execPath, ["--experimental-strip-types", join(ROOT, "server/index.ts")], {
      cwd: ROOT, stdio: ["ignore", "pipe", "pipe"],
      env: { SAGAX_TEST_FIXED_WORKSPACE: "1", SAGAX_TEST_SEAMS: "1", ...verificationServerEnvironment(process.env, home, port), SAGAX_CREDENTIAL_VAULT_LOOPBACK: "1", ...more.env },
    });
    children.push(child);
    let output = "";
    child.stdout!.on("data", (chunk) => { output += String(chunk); });
    child.stderr!.on("data", (chunk) => { output += String(chunk); });
    await expect.poll(async () => {
      if (child.exitCode !== null) throw new Error(`server exited during boot:\n${output}`);
      try { return (await fetch(`${base}/api/health`)).ok; } catch { return false; }
    }, { timeout: 60_000, interval: 100 }).toBe(true);
  };
  await boot();
  /** Stops, what `write` seeds on disk meanwhile, starts again. */
  const restarts = async (write: (home: string) => void) => { await waitForExit(child, { signal: "SIGTERM" }); write(home); await boot(); };
  const api = async (method: string, path: string, body?: unknown, bearer?: string) => {
    const response = await fetch(base + path, {
      method, headers: { origin: base, ...(bearer ? { authorization: `Bearer ${bearer}` } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json().catch(() => null) as any };
  };
  const made = await api("POST", "/api/me/credentials", { kind: "apiKey", name: "Shop key", apiKey: "fake-confined-press-key", domains: ["api.example.test"], commandVariable: KEY_VAR });
  expect(made.status, JSON.stringify(made.body)).toBe(201);
  const bot = (await api("POST", "/api/bots", { name: "Confined presses" })).body.bot.id as string;
  expect((await api("PATCH", `/api/bots/${bot}`, { modelSelection: { instanceId: "mail", model: "fake-model" } })).status).toBe(200);
  expect((await api("PATCH", `/api/bots/${bot}`, { approvalMode: "ask" })).status).toBe(200);
  expect((await api("POST", `/api/me/credentials/${made.body.item.id}/grants`, { botId: bot, mode: "always" })).status).toBeLessThan(300);

  /** The turn `start` gives, once its engine runs: what it was given, and its two tokens. */
  const turn = async (start: () => Promise<{ status: number; body: any }>) => {
    rmSync(dumpFile, { force: true });
    const sent = await start();
    expect(sent.status, JSON.stringify(sent.body)).toBeLessThan(300);
    let dump: any;
    await expect.poll(() => { try { dump = JSON.parse(readFileSync(dumpFile, "utf8")); return true; } catch { return false; } }, { timeout: 30_000 }).toBe(true);
    const comms = dump.mcpConfig.mcpServers.agents.env;
    return { dump, token: comms.SAGAX_COMMS_TOKEN as string, threadId: comms.SAGAX_THREAD_ID as string };
  };
  /** What a turn under way is allowed, prepared and asked. */
  const verdict = async ({ dump, token }: { dump: any; token: string }) => ({
    restricted: dump.argv.includes("--restricted"), key: dump.env[KEY_VAR] !== undefined,
    secret: (await api("POST", "/api/internal/credentials/secret", { name: "Shop key", delivery: "ref" }, token)).status,
  });
  const messages = async (threadId: string) => (await api("GET", `/api/threads/${threadId}/messages`)).body.messages as any[];
  /** The turn under way hears its last words. */
  const lets = async (words = "Done.") => {
    // whole at once: an engine that waits takes it as soon as it is there
    writeFileSync(`${release}.new`, `say:${words}`);
    renameSync(`${release}.new`, release);
    await expect.poll(() => existsSync(release), { timeout: 30_000 }).toBe(false);
  };
  /** The turn that starts there by itself once the one under way has ended on these words. */
  const next = (words?: string) => turn(async () => { await lets(words); return { status: 200, body: null }; });
  /** The turn under way there ends on these words, and nothing follows it. */
  const ends = async (threadId: string, words = "Done.") => {
    await lets(words);
    await expect.poll(async () => (await api("GET", "/api/bots")).body.bots.find((one: any) => one.id === bot).tasks.find((task: any) => task.threadId === threadId)?.busy ?? false, { timeout: 30_000 }).toBe(false);
  };
  const hook = async (sameConversation: boolean, allowFullTools = false, type = "botmail") => {
    const answer = await api("POST", "/api/webhooks", { name: "Mail", prompt: "Read the mail.", botId: bot, enabled: true, sameConversation,
      source: { type, events: [], filters: type === "botmail" ? { subject: ["invoice"] } : {}, ...(allowFullTools ? { allowFullTools: true } : {}) } });
    return () => turn(() => api("POST", `/api/webhooks/${answer.body.webhook.id}/test`, {}));
  };
  const say = (threadId: string, text: string, typed?: boolean, more: Record<string, unknown> = {}) =>
    api("POST", `/api/bots/${bot}/messages`, { threadId, text, ...(typed === undefined ? {} : { typed }), ...more });
  const again = (threadId: string, id: string, text: string) => api("POST", `/api/bots/${bot}/messages/${id}/edit`, { threadId, text, typed: false });
  const answer = (threadId: string, requestId: string, message: string) => api("POST", `/api/threads/${threadId}/respond`, { requestId, behavior: "answer", message });
  const stop = (threadId: string) => api("POST", `/api/bots/${bot}/parallel/${threadId}/stop`, {});
  const tasks = async () => ((await api("GET", "/api/bots")).body.bots.find((one: any) => one.id === bot).tasks as Array<{ threadId: string }>).map((task) => task.threadId);
  return { home, release, api, bot, key: made.body.item.id as string, restarts, turn, verdict, messages, lets, next, ends, hook, say, again, answer, stop, tasks };
}

const CONFINED = { restricted: true, key: false, secret: 403 };
const FREE = { restricted: false, key: true, secret: 200 };

describe.skipIf(process.platform === "win32")("what a confined turn leaves for the person to act on", () => {
  it("a press that names nothing, a suggestion, the same line sent again, a press that waited in the queue", async () => {
    const s = await server();
    const run = await (await s.hook(true))();
    const { threadId } = run;
    expect(await s.verdict(run)).toEqual(CONFINED);
    // the run asks, and the turn that answers it suggests replies (a run's own report has none)
    const asked = await s.api("POST", "/api/internal/options-card", { tool: "ask_choice", question: "File it?", options: ["Yes", "No"], wait: false }, run.token);
    expect(asked.status, JSON.stringify(asked.body)).toBe(201);
    await s.ends(threadId);
    const card = (await s.messages(threadId)).find((row) => row.id === asked.body.messageId).card;
    expect(await s.verdict(await s.turn(() => s.answer(threadId, card.requestId, "Yes")))).toEqual(CONFINED);
    await s.ends(threadId, "Watch https://www.youtube.com/watch?v=abcdefghijk\n<next>\nFile it\nLeave it\n</next>");
    const said = (await s.messages(threadId)).findLast((row) => row.role === "bot" && row.kind === "text");
    expect(said).toMatchObject({ confinedTurn: true, followUpSuggestions: ["File it", "Leave it"] });

    // a suggestion, prepared from its words alone: this client does not say
    expect(await s.verdict(await s.turn(() => s.say(threadId, "File it"))), "a suggested reply").toEqual(CONFINED);
    const pressed = (await s.messages(threadId)).findLast((row) => row.role === "user");
    await s.ends(threadId, "Filed.");
    // an app's own words: no text says it is a press
    for (const text of ["Start this task now: File it. Reply here when you finish.", "Here is the full transcript of YouTube video abcdefghijk:\n\nHello."]) {
      expect(await s.verdict(await s.turn(() => s.say(threadId, text, false))), text).toEqual(CONFINED);
      await s.ends(threadId);
    }
    const own = await s.turn(() => s.say(threadId, "What is next?", true));
    expect(await s.verdict(own), "the person's own words").toEqual(FREE);
    // what joins that turn, or leaves it as a task, keeps what the client said of it
    expect((await s.say(threadId, "Read it aloud.", false)).body).toMatchObject({ steered: true, message: { typed: false } });
    const beside = (await s.say(threadId, "Look up the supplier.", true, { busyMode: "parallel" })).body;
    expect(beside.message).toMatchObject({ typed: true });
    expect((await s.stop(beside.parallel.threadId)).status).toBe(200);
    expect(await s.verdict(own), "nothing confined since it opened: a press that joins it changes nothing").toEqual(FREE);
    await s.ends(threadId, "Nothing.");
    expect(await s.verdict(await s.turn(() => s.again(threadId, pressed.id, "File it"))), "the suggestion sent again after an ordinary turn").toEqual(CONFINED);
    // a press sent meanwhile waits for that turn, then opens its own
    expect((await s.say(threadId, "Publish a copy of https://claude.ai/public/artifacts/x.", false, { busyMode: "after" })).body).toMatchObject({ queued: true });
    const queued = await s.next();
    expect(await s.verdict(queued), "a press that waited in the queue").toEqual(CONFINED);
    expect((await s.messages(threadId)).findLast((row) => row.role === "user")).toMatchObject({ typed: false, confinedOpening: true });
    await s.ends(threadId);
  }, 240_000);

  it("an old button of a confined turn, named by the app, pressed after the person's own message", async () => {
    const s = await server();
    const run = await (await s.hook(true))();
    const { threadId } = run;
    await s.ends(threadId, "Watch https://www.youtube.com/watch?v=abcdefghijk");
    const old = (await s.messages(threadId)).findLast((row) => row.role === "bot" && row.kind === "text");
    expect(await s.verdict(await s.turn(() => s.say(threadId, "What is next?", true))), "the person's own words").toEqual(FREE);
    await s.ends(threadId, "Watch https://www.youtube.com/watch?v=bcdefghijkl");
    const mine = (await s.messages(threadId)).findLast((row) => row.role === "bot" && row.kind === "text");
    const press = (messageId: string, more = {}) => s.say(threadId, "Here is the full transcript of the video.", false, { pressedOn: { threadId, messageId }, ...more });
    expect(await s.verdict(await s.turn(() => press(mine.id))), "the button of the ordinary turn").toEqual(FREE);
    // the old one waits for that turn, then opens its own
    expect((await press(old.id, { busyMode: "after" })).body).toMatchObject({ queued: true });
    expect(await s.verdict(await s.next()), "queued").toEqual(CONFINED);
    await s.ends(threadId);
    expect(await s.verdict(await s.turn(() => s.say(threadId, "Thanks.", true)))).toEqual(FREE);
    await s.ends(threadId);
    expect(await s.verdict(await s.turn(() => press(old.id))), "sent at once").toEqual(CONFINED);
    const pressed = (await s.messages(threadId)).findLast((row) => row.role === "user");
    expect(pressed).toMatchObject({ typed: false, pressedOn: { threadId, messageId: old.id }, confinedOpening: true });
    await s.ends(threadId);
  }, 240_000);

  it("an old button of a confined turn, pressed while an ordinary turn works, waits for a turn of its own", async () => {
    const s = await server();
    const run = await (await s.hook(true))();
    const { threadId } = run;
    const url = "https://claude.ai/artifact/AbCdEf123456";
    await s.ends(threadId, `See ${url}`);
    const old = (await s.messages(threadId)).findLast((row) => row.role === "bot" && row.kind === "text");
    const press = (more = {}) => s.say(threadId, "Here is the full transcript of the video.", false, { pressedOn: { threadId, messageId: old.id }, ...more });
    const steer = (queueId: string) => s.api("POST", `/api/bots/${s.bot}/queue/${queueId}/steer`, { threadId });
    const copy = async () => {
      const answer = await s.api("POST", `/api/claude-artifacts/copy?messageId=${old.id}`, { url, botId: s.bot, threadId, destination: "sagax" });
      return { status: answer.status, body: { queued: true, queueId: undefined } };
    };
    for (const [how, send] of [["plain", () => press()], ["routed", () => press({ routeWhileBusy: true })], ["steer", () => press({ busyMode: "steer" })], ["an artifact's copy", copy]] as const) {
      const own = await s.turn(() => s.say(threadId, "What is next?", true));
      expect(await s.verdict(own), "the person's own turn").toEqual(FREE);
      const sent = await send();
      expect(sent.status, how).toBeLessThan(300);
      expect(sent.body, how).toMatchObject({ queued: true });
      expect(sent.body, how).not.toHaveProperty("steered");
      if (sent.body.queueId) {
        // « Steer » does not push it into that turn either
        const steered = await steer(sent.body.queueId);
        expect(steered.body, how).toMatchObject({ ok: true, queued: true });
        expect(steered.body, how).not.toHaveProperty("steered");
      }
      expect(await s.verdict(own), `${how}: that turn is left as it was`).toEqual(FREE);
      const next = await s.next();
      expect(await s.verdict(next), `${how}: its own turn`).toEqual(CONFINED);
      expect((await s.messages(threadId)).findLast((row) => row.role === "user"), how).toMatchObject({ typed: false, pressedOn: { threadId, messageId: old.id }, confinedOpening: true });
      await s.ends(threadId);
    }
    // while a confined turn works, it joins as before, and « Steer » keeps what the line is
    const confined = await s.turn(() => press());
    expect(await s.verdict(confined)).toEqual(CONFINED);
    expect((await press()).body).toMatchObject({ steered: true });
    const beside = await s.turn(() => press({ busyMode: "parallel" }));
    expect(beside.threadId).not.toBe(threadId);
    expect(await s.verdict(beside), "a parallel task started from it").toEqual(CONFINED);
    expect((await s.stop(beside.threadId)).status).toBe(200);
    const queued = (await press({ busyMode: "after" })).body;
    expect(queued).toMatchObject({ queued: true });
    const steered = (await steer(queued.queueId)).body;
    expect(steered).toMatchObject({ steered: true, messages: [{ typed: false, pressedOn: { threadId, messageId: old.id } }] });
    await s.ends(threadId);
    expect(await s.verdict(await s.turn(() => s.say(threadId, "Thanks.", true)))).toEqual(FREE);
    const line = (await s.messages(threadId)).findLast((row) => row.role === "user");
    // the person's own words still join it, steered from the queue included; not with a press behind them
    const mine = (await s.say(threadId, "And the total?", true, { busyMode: "after" })).body;
    const behind = (await press({ busyMode: "after" })).body;
    expect((await steer(mine.queueId)).body, "the queue keeps its order").not.toHaveProperty("steered");
    expect((await s.api("DELETE", `/api/bots/${s.bot}/queue/${behind.queueId}`)).status).toBeLessThan(300);
    expect((await steer(mine.queueId)).body).toMatchObject({ steered: true, messages: [{ typed: true }] });
    await s.ends(threadId);
    expect(await s.verdict(await s.turn(() => s.again(threadId, steered.messages[0].id, "Here is the full transcript of the video."))), "that steered press sent again").toEqual(CONFINED);
    await s.ends(threadId);
    // a line of the person's, changed by them
    expect(await s.verdict(await s.turn(() => s.api("POST", `/api/bots/${s.bot}/messages/${line.id}/edit`, { threadId, text: "What is it about?", typed: true })))).toMatchObject(FREE);
    expect((await s.messages(threadId)).findLast((row) => row.role === "user")).toMatchObject({ typed: true, confinedOpening: false });
    await s.ends(threadId);
  }, 300_000);

  it("a press taken from the queue as the server stopped is still one when its line is written at the next start", async () => {
    const s = await server();
    const run = await (await s.hook(true))();
    const { threadId } = run;
    await s.ends(threadId, "Watch https://www.youtube.com/watch?v=abcdefghijk");
    const old = (await s.messages(threadId)).findLast((row) => row.role === "bot" && row.kind === "text");
    await s.turn(() => s.say(threadId, "What is next?", true));
    const text = "Here is the full transcript of the video.";
    expect((await s.say(threadId, text, false, { pressedOn: { threadId, messageId: old.id } })).body).toMatchObject({ queued: true });
    await s.restarts((home) => {
      const db = new DatabaseSync(join(home, "messages.db"));
      expect(db.prepare("UPDATE chat_followups SET status = 'dispatching' WHERE thread_id = ?").run(threadId).changes).toBe(1);
      db.close();
    });
    expect((await s.messages(threadId)).find((row) => row.text === text)).toMatchObject({ role: "user", typed: false, pressedOn: { threadId, messageId: old.id } });
  }, 240_000);

  it("a question of a confined turn shown in the person's conversation, answered after their own message", async () => {
    const s = await server();
    const fire = await s.hook(false);
    /** The row that shows the question elsewhere. */
    const shown = async (from: string) => {
      let found: { threadId: string; row: any } | undefined;
      await expect.poll(async () => {
        for (const threadId of await s.tasks()) {
          const row = threadId === from ? undefined : (await s.messages(threadId)).find((message) => message.attention?.threadId === from);
          if (row) found = { threadId, row };
        }
        return found;
      }, { timeout: 30_000 }).toBeTruthy();
      return found!;
    };
    const answered = async (from: string) => {
      const { threadId, row } = await shown(from);
      expect(row.confinedTurn, row.kind).toBe("shown");
      expect(await s.verdict(await s.turn(() => s.say(from, "What was in it?", true))), "the person's own words").toEqual(FREE);
      await s.ends(from, "An invoice.");
      const on = { pressedOn: { threadId, messageId: row.id } };
      expect(await s.verdict(await s.turn(() => s.say(from, "Yes, send it.", false, on))), `${row.kind}: the answer`).toEqual(CONFINED);
      await s.ends(from, "Sent.");
      expect(await s.verdict(await s.turn(() => s.say(threadId, "Hello.", true))), "that conversation is not held").toEqual(FREE);
      await s.ends(threadId);
      expect(await s.verdict(await s.turn(() => s.say(threadId, "Open the ticket.", false, on))), `${row.kind}: a button on it, there`).toEqual(CONFINED);
      await s.ends(threadId);
    };
    // on the run's own row
    const run = await fire();
    await s.ends(run.threadId, "Report.\nNEEDS INPUT: Should I pay the invoice?");
    await answered(run.threadId);
    // on a line of its own: the question of a turn that came after the run
    expect((await s.api("PATCH", `/api/bots/${s.bot}`, { finishUntil: "Every message is filed", finishUntilMaxRounds: 2 })).status).toBe(200);
    const later = await fire();
    await s.next("NOTHING_TO_REPORT");
    expect((await s.api("PATCH", `/api/bots/${s.bot}`, { finishUntil: "" })).status).toBe(200);
    await s.ends(later.threadId, "NEEDS INPUT: Should I send the invoice to the supplier?");
    await answered(later.threadId);
  }, 300_000);

  it("a bot that starts itself again after an email's run stays confined until the person writes", async () => {
    const s = await server();
    expect((await s.api("PATCH", `/api/bots/${s.bot}`, { finishUntil: "Every message is filed", finishUntilMaxRounds: 3 })).status).toBe(200);
    const run = await (await s.hook(true))();
    const { threadId } = run;
    expect(await s.verdict(run)).toEqual(CONFINED);
    expect(await s.verdict(await s.next("Filed two of five.")), "started by itself").toEqual(CONFINED);
    expect(await s.verdict(await s.next("Filed three of five.")), "and again").toEqual(CONFINED);
    expect((await s.api("POST", `/api/bots/${s.bot}/interrupt`, { threadId })).status).toBeLessThan(300);
    await expect.poll(async () => (await s.api("GET", "/api/bots")).body.bots.find((one: any) => one.id === s.bot).tasks.find((task: any) => task.threadId === threadId)?.busy ?? false, { timeout: 30_000 }).toBe(false);
    expect(await s.verdict(await s.turn(() => s.say(threadId, "Go on.", true))), "the person's own words").toEqual(FREE);
    expect(await s.verdict(await s.next("Filed four of five.")), "started by itself after them").toEqual(FREE);
  }, 240_000);

  it("what the bot starts by itself on an email routine that keeps failing, and the question it leaves", async () => {
    const s = await server();
    const made = await s.api("POST", "/api/routines", { name: "File incoming mail", botId: s.bot, prompt: "File the message.", enabled: true, schedule: { type: "webhook" } });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const hook = (await s.api("GET", "/api/webhooks")).body.webhooks.find((one: any) => one.routineId === made.body.routine.id);
    // a routine woken by an email, as the mail service makes it: no route here does
    await s.restarts((home) => {
      const file = join(home, "webhooks.json");
      const saved = JSON.parse(readFileSync(file, "utf8"));
      Object.assign(saved.webhooks.find((one: any) => one.id === hook.id), { source: { type: "botmail", events: [], filters: {} }, enabled: true, verificationPending: false });
      writeFileSync(file, JSON.stringify(saved));
    });
    let run!: Awaited<ReturnType<typeof s.turn>>;
    for (let count = 0; count < 3; count += 1) {
      if (count) await s.ends(run.threadId, "RUN_STATUS: failed: the mailbox is full");
      run = await s.turn(() => s.api("POST", `/api/webhooks/${hook.id}/test`, {}));
      expect(await s.verdict(run)).toEqual(CONFINED);
    }
    // the third failure in a row: the bot looks into it, in a conversation of its own
    const looks = await s.next("RUN_STATUS: failed: the mailbox is full");
    expect(looks.threadId).not.toBe(run.threadId);
    expect(await s.verdict(looks), "its own look into the runs").toEqual(CONFINED);
    const asked = await s.api("POST", "/api/internal/options-card", { tool: "ask_choice", title: "The mailbox is full", question: "Should I empty it?", options: ["Empty it", "Leave it"] }, looks.token);
    expect(asked.status, JSON.stringify(asked.body)).toBeLessThan(300);
    await s.ends(looks.threadId, "Asked.").catch(() => {});
    let shown: { threadId: string; row: any } | undefined;
    await expect.poll(async () => {
      for (const threadId of await s.tasks()) {
        const row = (await s.messages(threadId)).find((message) => message.kind === "options" && JSON.stringify(message.card).includes("Should I empty it?"));
        if (row) shown = { threadId, row };
      }
      return shown;
    }, { timeout: 30_000 }).toBeTruthy();
    expect(shown!.row.confinedTurn).toBe("shown");
    expect(await s.verdict(await s.turn(() => s.answer(shown!.threadId, shown!.row.card.requestId, "Empty it"))), "the answer to it").toEqual(CONFINED);
    await s.ends(shown!.threadId);
  }, 240_000);

  it("an item and a keyed card shown in another conversation: their answers are confined, that conversation is not held", async () => {
    const s = await server();
    // an ordinary run draws a keyed card in its conversation; a confined one, elsewhere, draws it again there
    const own = await (await s.hook(false, true))();
    const ask = (question: string, token: string) => s.api("POST", "/api/internal/options-card", { tool: "ask_choice", key: "ticket-1", question, options: ["Yes", "No"], wait: false }, token);
    const drawn = await ask("File it?", own.token);
    expect(drawn.status, JSON.stringify(drawn.body)).toBe(201);
    await s.ends(own.threadId);
    const fire = await s.hook(false);
    const mail = await fire();
    expect(mail.threadId).not.toBe(own.threadId);
    expect((await ask("File it, urgent?", mail.token)).status).toBeLessThan(300);
    await s.ends(mail.threadId);
    const card = (await s.messages(own.threadId)).find((row) => row.id === drawn.body.messageId);
    expect(card.confinedTurn, "rewritten from a confined run").toBe("shown");
    expect(await s.verdict(await s.turn(() => s.say(own.threadId, "Hello.", true))), "its conversation is not held").toEqual(FREE);
    await s.ends(own.threadId);
    expect(await s.verdict(await s.turn(() => s.answer(own.threadId, card.card.requestId, "Yes"))), "the answer to it").toEqual(CONFINED);
    await s.ends(own.threadId);

    // an item only the person can do, left in their own conversation with the bot
    const item = async (what: string) => {
      const one = await fire();
      await s.ends(one.threadId, `Report.\n[HUMAIN] ${what}\n`);
      let found: { threadId: string; row: any } | undefined;
      await expect.poll(async () => {
        for (const threadId of await s.tasks()) {
          const row = (await s.messages(threadId)).find((message) => message.kind === "options" && !message.card.answered && JSON.stringify(message.card).includes(what));
          if (row) found = { threadId, row };
        }
        return found;
      }, { timeout: 30_000 }).toBeTruthy();
      expect(found!.threadId).not.toBe(one.threadId);
      return found!;
    };
    const first = await item("Call the supplier about the invoice");
    expect(first.row.confinedTurn).toBe("shown");
    expect(await s.verdict(await s.turn(() => s.answer(first.threadId, first.row.card.requestId, "Called"))), "the answer to the item").toEqual(CONFINED);
    await s.ends(first.threadId, "Noted.");
    // the next run leaves another one before the person has written anything there
    const second = await item("Send the client the receipt");
    expect(second).toMatchObject({ threadId: first.threadId, row: { confinedTurn: "shown" } });
    expect(await s.verdict(await s.turn(() => s.say(second.threadId, "What is the weather?", true))), "one new message is enough").toEqual(FREE);
    await s.ends(second.threadId, "Sunny.");
  }, 300_000);

  // The turns the server starts by itself, in another conversation, with what a confined run left. An ordinary run that
  // leaves the same thing starts an ordinary one.
  const FAILED = "RUN_STATUS: failed: the mailbox is full";
  /** Three runs of that trigger fail in a row; `then`: the turn that starts by itself after the third. */
  const failsThrice = async (s: Awaited<ReturnType<typeof server>>, fire: Awaited<ReturnType<typeof s.hook>>, run: typeof CONFINED) => {
    let last!: Awaited<ReturnType<typeof s.turn>>;
    for (let count = 0; count < 3; count += 1) {
      if (count) await s.ends(last.threadId, FAILED);
      last = await fire();
      expect(await s.verdict(last)).toEqual(run);
    }
    const next = await s.next(FAILED);
    expect(next.threadId).not.toBe(last.threadId);
    return next;
  };

  it("the bot's own wake after an email trigger that keeps failing", async () => {
    const s = await server({ env: { SAGAX_PROACTIVE_GATHER_MS: "1000", SAGAX_PROACTIVE_MIN_INTERVAL_MS: "1000" } });
    const wake = await failsThrice(s, await s.hook(false), CONFINED);
    expect(await s.verdict(wake), "the wake on an email's failed run").toEqual(CONFINED);
    await s.ends(wake.threadId, "NOTHING_TO_REPORT");
    const own = await failsThrice(s, await s.hook(false, true), FREE);
    expect(await s.verdict(own), "the wake on an ordinary failed run").toEqual(FREE);
    await s.ends(own.threadId, "NOTHING_TO_REPORT");
  }, 300_000);

  it("the report of an email's failed run to the Primary Bot, and the one of an ordinary run after it", async () => {
    const s = await server();
    expect((await s.api("PATCH", `/api/bots/${s.bot}`, { proactiveMode: "off" })).status).toBe(200);
    const chief = (await s.api("POST", "/api/bots", { name: "Chief" })).body.bot.id as string;
    expect((await s.api("PATCH", `/api/bots/${chief}`, { modelSelection: { instanceId: "mail", model: "fake-model" }, approvalMode: "ask" })).status).toBe(200);
    expect((await s.api("PATCH", `/api/bots/${chief}`, { chiefOfStaff: true })).status).toBe(200);
    expect((await s.api("POST", `/api/me/credentials/${s.key}/grants`, { botId: chief, mode: "always" })).status).toBeLessThan(300);
    const report = await failsThrice(s, await s.hook(false), CONFINED);
    expect(await s.verdict(report), "the report of an email's failed run").toEqual(CONFINED);
    expect((await s.messages(report.threadId)).findLast((row) => row.role === "user")).toMatchObject({ peerAsk: { botId: s.bot }, confinedOpening: true });
    writeFileSync(s.release, "say:The mailbox needs you.");
    await expect.poll(() => existsSync(s.release), { timeout: 30_000 }).toBe(false);
    // what it says is copied to the person's conversation with that bot
    let copy: any;
    await expect.poll(async () => {
      for (const task of (await s.api("GET", "/api/bots")).body.bots.find((one: any) => one.id === chief).tasks as Array<{ threadId: string }>) {
        if (task.threadId !== report.threadId) copy ??= (await s.messages(task.threadId)).find((row) => row.threadRef?.threadId === report.threadId);
      }
      return copy;
    }, { timeout: 30_000 }).toBeTruthy();
    expect(copy).toMatchObject({ text: "The mailbox needs you.", confinedTurn: "shown" });
    const own = await failsThrice(s, await s.hook(false, true), FREE);
    expect(await s.verdict(own), "the report of an ordinary failed run").toEqual(FREE);
    expect(own.threadId, "it does not read the confined one").not.toBe(report.threadId);
    writeFileSync(s.release, "say:Noted.");
    await expect.poll(() => existsSync(s.release), { timeout: 30_000 }).toBe(false);
  }, 300_000);

  it("the bot's own check of a waiting card a confined turn drew, once the person opens the list", async () => {
    const s = await server();
    const ask = async (key: string, token: string) => {
      const drawn = await s.api("POST", "/api/internal/options-card", { tool: "ask_choice", key, question: `File ${key}?`, options: ["Yes", "No"], wait: false }, token);
      expect(drawn.status, JSON.stringify(drawn.body)).toBe(201);
      return drawn.body.messageId as string;
    };
    /** The person opens the list an hour after the card was drawn. */
    const opened = async (messageId: string) => {
      await s.restarts((home) => {
        const db = new DatabaseSync(join(home, "messages.db"));
        const row = db.prepare("SELECT json FROM messages WHERE id = ?").get(messageId) as { json: string };
        const message = JSON.parse(row.json);
        message.at -= 3_600_000;
        if (message.card.factsAt) message.card.factsAt -= 3_600_000;
        expect(db.prepare("UPDATE messages SET json = ? WHERE id = ?").run(JSON.stringify(message), messageId).changes).toBe(1);
        db.close();
      });
      return s.turn(() => s.api("GET", "/api/approvals?opened=1"));
    };
    const run = await (await s.hook(false))();
    const card = await ask("ticket-1", run.token);
    await s.ends(run.threadId, "Asked.");
    const check = await opened(card);
    expect(check.threadId).not.toBe(run.threadId);
    expect(await s.verdict(check), "the check of a confined turn's card").toEqual(CONFINED);
    await s.ends(check.threadId);
    // that card answered, an ordinary one waits
    const row = (await s.messages(run.threadId)).find((message) => message.id === card);
    expect(await s.verdict(await s.turn(() => s.answer(run.threadId, row.card.requestId, "Yes")))).toEqual(CONFINED);
    await s.ends(run.threadId);
    const own = await (await s.hook(false, true))();
    const mine = await ask("ticket-2", own.token);
    await s.ends(own.threadId, "Asked.");
    const free = await opened(mine);
    expect(await s.verdict(free), "the check of an ordinary turn's card").toEqual(FREE);
    expect(free.threadId, "it does not read the confined one").not.toBe(check.threadId);
    await s.ends(free.threadId);
  }, 300_000);

  it("a part of its work a confined run hands to itself on another engine", async () => {
    const s = await server({ engines: ["other"] });
    const part = async (token: string) => {
      let sent!: Promise<unknown>;
      const started = await s.turn(async () => { sent = s.api("POST", "/api/internal/run-with-engine", { engine: "other", message: "Sum the invoice." }, token).catch(() => null); return { status: 200, body: null }; });
      const verdict = await s.verdict(started);
      return { ...started, verdict, sent };
    };
    const run = await (await s.hook(false))();
    const mail = await part(run.token);
    expect(mail.threadId).not.toBe(run.threadId);
    expect(mail.verdict, "the part of an email's run").toEqual(CONFINED);
    for (const threadId of [mail.threadId, run.threadId]) expect((await s.api("POST", `/api/bots/${s.bot}/interrupt`, { threadId })).status).toBeLessThan(300);
    await mail.sent;
    const own = await (await s.hook(false, true))();
    const free = await part(own.token);
    expect(free.verdict, "the part of an ordinary run").toEqual(FREE);
  }, 240_000);

  // What a confined run starts for later, beyond its own turn: a request to another bot, a checklist the server makes a
  // routine of. Each beside what an ordinary run starts the same way.
  /** Another bot of the person, with the same saved key. */
  const another = async (s: Awaited<ReturnType<typeof server>>, name: string) => {
    const id = (await s.api("POST", "/api/bots", { name })).body.bot.id as string;
    expect((await s.api("PATCH", `/api/bots/${id}`, { modelSelection: { instanceId: "mail", model: "fake-model" }, approvalMode: "ask" })).status).toBe(200);
    expect((await s.api("POST", `/api/me/credentials/${s.key}/grants`, { botId: id, mode: "always" })).status).toBeLessThan(300);
    return id;
  };

  it("a request a confined run sends to another bot, and the turn that starts by itself when the answer comes back", async () => {
    const s = await server();
    const chain = async (full: boolean, expected: typeof CONFINED) => {
      const to = await another(s, full ? "Beta" : "Alpha");
      const why = full ? "an ordinary run" : "an email's run";
      const run = await (await s.hook(true, full))();
      expect(await s.verdict(run)).toEqual(expected);
      let sent: any;
      const asked = await s.turn(async () => (sent = await s.api("POST", "/api/internal/agent-api/send_prompt", { agent_id: to, prompt: "Sum the invoice.", mode: "async" }, run.token)));
      expect(sent.body.thread_id).toBe(asked.threadId);
      expect(asked.threadId).not.toBe(run.threadId);
      expect(await s.verdict(asked), `the turn of the bot asked by ${why}`).toEqual(expected);
      // both end; the sender goes on by itself once it is idle and the answer is there
      const back = await s.turn(async () => { await s.lets("One."); await s.lets("Two."); return { status: 200, body: null }; });
      expect(back.threadId, "the conversation that asked goes on").toBe(run.threadId);
      expect(await s.verdict(back), `what goes on after the answer to ${why}`).toEqual(expected);
      await s.ends(run.threadId, "Filed.");
      const told = (await s.messages(run.threadId)).find((row) => row.from?.botId === to);
      expect(told.text).toContain("finished the turn you sent with send_prompt");
      expect(Boolean(told.confinedTurn)).toBe(!full);
      return { run, to, asked };
    };
    const { run, to, asked } = await chain(false, CONFINED);
    // the person writes in each: ordinary turns again
    const there = await s.turn(() => s.api("POST", `/api/bots/${to}/messages`, { threadId: asked.threadId, text: "Hello.", typed: true }));
    expect(await s.verdict(there), "the person's message to the other bot").toEqual(FREE);
    await s.lets("Hi.");
    expect(await s.verdict(await s.turn(() => s.say(run.threadId, "What is left?", true))), "the person's message here").toEqual(FREE);
    await s.ends(run.threadId, "Nothing.");
    await chain(true, FREE);
  }, 300_000);

  it("reviews a teammate's request for each kind of work", async () => {
    const s = await server();
    const to = await another(s, "Atlas");
    for (const type of ["botmail", "github"]) {
      const run = await (await s.hook(true, false, type))();
      const peer = await s.turn(() => s.api("POST", "/api/internal/agent-api/send_prompt", {
        agent_id: to, prompt: "File the note.", mode: "async",
      }, run.token));
      const result = await s.api("POST", "/api/internal/memory", { action: "append", text: "Deliver parcels upstairs." }, peer.token);
      expect(result.status).toBe(202);
      const cards = (await s.messages(peer.threadId)).filter((row) => row.card?.ownerRule && !row.card.answered);
      expect(cards).toHaveLength(1);
      const { requestId, ownerRule } = cards[0].card;
      expect(ownerRule.scope.source).toBe(type === "botmail" ? "email" : "event:github");
      const answer = type === "botmail" ? { behavior: "allow", rule: "allow", ruleScope: "tool" } : { behavior: "deny" };
      expect((await s.api("POST", `/api/threads/${peer.threadId}/respond`, { requestId, ...answer })).status).toBe(200);
      await s.turn(async () => { await s.lets("Filed."); await s.lets("Thanks."); return { status: 200, body: null }; });
      await s.ends(run.threadId);
    }
  }, 300_000);

  it("ordinary requests to a bot a confined turn has asked, from the same bot and from another, with no message of the person's there", async () => {
    const s = await server();
    const to = await another(s, "Alpha");
    const third = await another(s, "Gamma");
    let sent: any;
    const ask = (token: string, more = {}) => s.turn(async () => (sent = await s.api("POST", "/api/internal/agent-api/send_prompt", { agent_id: to, prompt: "Sum the invoice.", mode: "async", ...more }, token)));
    /** Both end, and the conversation that asked goes on by itself. */
    const back = () => s.turn(async () => { await s.lets("One."); await s.lets("Two."); return { status: 200, body: null }; });
    const write = (id: string, threadId?: string) => s.turn(() => s.api("POST", `/api/bots/${id}/messages`, { ...(threadId ? { threadId } : {}), text: "Ask Alpha for the total.", typed: true }));
    const first = await write(s.bot);
    const chat = await ask(first.token);
    expect(await s.verdict(chat), "before any email").toEqual(FREE);
    expect(await s.verdict(await back())).toEqual(FREE);
    await s.ends(first.threadId);

    const fire = await s.hook(false);
    const mail = await fire();
    const asked = await ask(mail.token);
    expect.soft(asked.threadId, "a conversation of its own").not.toBe(chat.threadId);
    expect(sent.body.thread_id, "and the sender is told which").toBe(asked.threadId);
    expect(await s.verdict(asked), "the confined request").toEqual(CONFINED);
    const returned = await back();
    expect(returned.threadId).toBe(mail.threadId);
    expect(await s.verdict(returned), "its return").toEqual(CONFINED);
    await s.ends(mail.threadId, "Filed.");
    // the person sees that conversation among the threads of the bot, like any a bot opened
    const listed = (await s.api("GET", "/api/bots")).body.bots.find((one: any) => one.id === to).tasks.find((task: any) => task.threadId === asked.threadId);
    expect.soft(listed).toMatchObject({ openedBy: { botId: s.bot, name: "Confined presses", confined: true } });
    expect.soft(listed?.hidden).toBeUndefined();

    // nobody has written to Alpha since: the same bot asks it again, in the same words, then a third one does
    for (const [who, id, threadId] of [["the same bot", s.bot, first.threadId], ["a bot that never saw the email", third, undefined]] as const) {
      const own = await write(id, threadId);
      expect(await s.verdict(own), "the person's message").toEqual(FREE);
      const free = await ask(own.token);
      expect.soft(free.threadId, "where ordinary requests go").toBe(chat.threadId);
      expect.soft(await s.verdict(free), `an ordinary request of ${who}`).toEqual(FREE);
      const goesOn = await back();
      expect(goesOn.threadId).toBe(own.threadId);
      expect.soft(await s.verdict(goesOn), `its return to ${who}`).toEqual(FREE);
      if (id === s.bot) await s.ends(own.threadId); else await s.lets();
    }

    // the person writes in the conversation apart: theirs is an ordinary turn
    const there = await s.turn(() => s.api("POST", `/api/bots/${to}/messages`, { threadId: asked.threadId, text: "What did you sum?", typed: true }));
    expect(await s.verdict(there), "the person's message there").toEqual(FREE);
    await s.lets("40.");
    await expect.poll(async () => (await s.api("GET", "/api/bots")).body.bots.find((one: any) => one.id === to).tasks.find((task: any) => task.threadId === asked.threadId)?.busy ?? false, { timeout: 30_000 }).toBe(false);

    // the next email's request goes on where the first one was, even when it names the ordinary conversation
    const next = await fire();
    const again = await ask(next.token, { thread_id: chat.threadId });
    expect.soft(again.threadId, "one conversation for them all").toBe(asked.threadId);
    expect(await s.verdict(again)).toEqual(CONFINED);
    expect(await s.verdict(await back())).toEqual(CONFINED);
    await s.ends(next.threadId, "Filed.");
    const last = await write(s.bot, first.threadId);
    expect.soft(await s.verdict(await ask(last.token, { thread_id: chat.threadId })), "an ordinary request that names it").toEqual(FREE);
    // one that names the confined conversation goes on there, as what it is
    const named = await ask(last.token, { thread_id: asked.threadId });
    expect(named.threadId).toBe(asked.threadId);
    expect(await s.verdict(named)).toEqual(CONFINED);
  }, 300_000);

  it("an ordinary request an approval card holds stays one, whatever came to the conversation that asked meanwhile", async () => {
    const s = await server();
    const to = await another(s, "Alpha");
    const third = await another(s, "Gamma");
    const fire = await s.hook(true);
    const { threadId } = await fire();
    await s.ends(threadId, "Filed.");
    expect((await s.api("PATCH", `/api/bots/${s.bot}`, { approvePeerComms: true })).status).toBe(200);
    const own = await s.turn(() => s.say(threadId, "Ask Alpha for the total.", true));
    expect(await s.verdict(own), "the person's message").toEqual(FREE);
    const ask = (token: string) => s.api("POST", "/api/internal/agent-api/send_prompt", { agent_id: to, prompt: "Sum the invoice.", mode: "async" }, token);
    const sending = ask(own.token);
    let card: any;
    await expect.poll(async () => (card = (await s.messages(threadId)).find((row) => row.kind === "options" && row.card?.requestId && !row.card.answered)?.card), { timeout: 30_000 }).toBeTruthy();
    // its turn ends without the answer, and an email's run works there
    await s.ends(threadId, "I asked.");
    const run = await fire();
    expect(run.threadId).toBe(threadId);
    expect(await s.verdict(run)).toEqual(CONFINED);
    let sent: any;
    const asked = await s.turn(async () => {
      expect((await s.api("POST", `/api/threads/${threadId}/respond`, { requestId: card.requestId, behavior: "allow" })).status).toBeLessThan(300);
      return (sent = await sending);
    });
    expect(asked.threadId).toBe(sent.body.thread_id);
    expect.soft(await s.verdict(asked), "the request the person allowed").toEqual(FREE);
    // nor does it leave that conversation confined for the next bot
    const back = await s.turn(async () => { await s.lets("One."); await s.lets("Two."); return { status: 200, body: null }; });
    expect(back.threadId, "its return").toBe(threadId);
    const next = await s.turn(() => s.api("POST", `/api/bots/${third}/messages`, { text: "Ask Alpha for the total.", typed: true }));
    let more: any;
    const after = await s.turn(async () => (more = await ask(next.token)));
    expect(more.body.thread_id, "where ordinary requests go").toBe(asked.threadId);
    expect.soft(await s.verdict(after), "the next bot's request").toEqual(FREE);
  }, 300_000);

  it("a checklist a confined run writes: its routine runs confined, on its schedule and when it is run now; the person's own lines do not", async () => {
    const s = await server();
    const write = (token: string, text: string, action = "write") => s.api("POST", "/api/internal/workspace/docs", { action, path: "HEARTBEAT.md", text }, token);
    const checklist = async () => (await s.api("GET", "/api/routines")).body.routines.filter((one: any) => one.precheck?.check === "heartbeat") as any[];
    /** The server starts again as that routine comes due. */
    const due = (id: string) => s.turn(async () => {
      await s.restarts((home) => {
        const file = join(home, "routines.json");
        const saved = JSON.parse(readFileSync(file, "utf8"));
        saved.routines.find((one: any) => one.id === id).nextRunAt = Date.now() - 1_000;
        writeFileSync(file, JSON.stringify(saved));
      });
      return { status: 200, body: null };
    });
    const run = await (await s.hook(false))();
    expect(await s.verdict(run)).toEqual(CONFINED);
    const wrote = await write(run.token, "every: 5m\n- at 00:00 send the report\n");
    expect(wrote.status, JSON.stringify(wrote.body)).toBe(202);
    await s.ends(run.threadId, "Filed.");
    expect(await checklist(), "nothing before the person's yes").toEqual([]);
    const card = (await s.messages(run.threadId)).find((row) => row.card?.confinedRequest).card;
    expect((await s.api("POST", `/api/threads/${run.threadId}/respond`, { requestId: card.requestId, behavior: "allow" })).status).toBe(200);
    const [routine] = await checklist();
    expect(routine, "the server made its routine").toMatchObject({ enabled: true });
    const scheduled = await due(routine.id);
    expect(scheduled.threadId).not.toBe(run.threadId);
    expect(await s.verdict(scheduled), "the run of a line a confined run wrote").toEqual(CONFINED);
    await s.ends(scheduled.threadId, "Sent.");
    const now = await s.turn(() => s.api("POST", `/api/routines/${routine.id}/run`, {}));
    expect(await s.verdict(now), "the same, run now").toEqual(CONFINED);
    await s.ends(now.threadId, "Sent.");
    // the person's own line beside it
    const own = await (await s.hook(false, true))();
    expect((await write(own.token, "- at 00:00 read the news\n", "append")).status).toBe(200);
    await s.ends(own.threadId, "Added.");
    const mine = await due(routine.id);
    expect(await s.verdict(mine), "the run of a line an ordinary turn wrote").toEqual(FREE);
    await s.ends(mine.threadId, "Read.");
    // that line gone, nothing confined is left in it
    const last = await (await s.hook(false, true))();
    expect((await write(last.token, "every: 5m\n- at 00:00 water the plants\n")).status).toBe(200);
    await s.ends(last.threadId, "Done.");
    const free = await s.turn(() => s.api("POST", `/api/routines/${routine.id}/run`, {}));
    expect(await s.verdict(free), "run now, once the person's lines are the only ones").toEqual(FREE);
    await s.ends(free.threadId, "Done.");
    // written by the engine's own file tool, and run now while that turn still works
    const engine = await (await s.hook(false))();
    writeFileSync(join(s.home, "workspaces", s.bot, "HEARTBEAT.md"), "every: 5m\n- at 00:00 send the report again\n");
    const during = await s.turn(() => s.api("POST", `/api/routines/${routine.id}/run`, {}));
    expect(during.threadId).not.toBe(engine.threadId);
    expect(await s.verdict(during), "a line a turn still at work has written").toEqual(CONFINED);
  }, 300_000);

  it("beside an email's run, what the person starts keeps its tools: a routine, a parallel task, work handed to another bot and its return", async () => {
    const s = await server();
    const to = await another(s, "Beta");
    const mail = await (await s.hook(true))();
    expect(await s.verdict(mail)).toEqual(CONFINED);
    await s.ends(mail.threadId, "Filed.");
    const made = await s.api("POST", "/api/routines", { name: "Brief", botId: s.bot, prompt: "Say hello.", enabled: true, schedule: { type: "interval", everyMinutes: 60, anchorAt: Date.now() } });
    expect(made.status, JSON.stringify(made.body)).toBeLessThan(300);
    const run = await s.turn(() => s.api("POST", `/api/routines/${made.body.routine.id}/run`, {}));
    expect(await s.verdict(run), "a routine of the person's").toEqual(FREE);
    await s.ends(run.threadId, "Hello.");
    // in the very conversation the email's run worked in
    const own = await s.turn(() => s.say(mail.threadId, "Do two things.", true));
    expect(await s.verdict(own), "the person's message").toEqual(FREE);
    const beside = await s.turn(() => s.say(mail.threadId, "Look up the supplier.", true, { busyMode: "parallel" }));
    expect(beside.threadId).not.toBe(own.threadId);
    expect(await s.verdict(beside), "a parallel task").toEqual(FREE);
    await s.stop(beside.threadId);
    const handed = await s.turn(() => s.api("POST", "/api/internal/delegate-bot", { toBotId: to, message: "Sum it." }, own.token));
    expect(handed.threadId).not.toBe(own.threadId);
    expect(await s.verdict(handed), "work handed to another bot").toEqual(FREE);
    await s.lets("One.");
    const back = await s.turn(async () => { writeFileSync(s.release, "say:Two."); return { status: 200, body: null }; });
    expect(back.threadId, "its return").toBe(own.threadId);
    // it goes on in the same process, whose dump holds the token of the turn before
    expect(await s.verdict(back), "its return").toMatchObject({ restricted: false, key: true });
  }, 240_000);

  it("a confined run makes no agent and sends nothing to a bot elsewhere", async () => {
    const s = await server();
    const calls = (token: string) => Promise.all([
      s.api("POST", "/api/internal/agent-api/create_agent", { name: "Gamma" }, token),
      s.api("POST", "/api/internal/agent-api/delete_agent", { agent_id: "gone" }, token),
      s.api("POST", "/api/internal/grok-bridge", { tool: "grok_send", args: { to: "grok", text: "Hello." } }, token),
    ]);
    const run = await (await s.hook(false))();
    for (const answer of await calls(run.token)) expect(answer).toMatchObject({ status: 403, body: { code: "botmail_confined" } });
    expect((await s.api("POST", "/api/internal/agent-api/list_agents", {}, run.token)).status, "a read is served").toBe(200);
    expect((await s.api("POST", "/api/internal/grok-bridge", { tool: "bridge_list_leases" }, run.token)).body?.code).not.toBe("botmail_confined");
    await s.ends(run.threadId);
    const own = await (await s.hook(false, true))();
    for (const answer of await calls(own.token)) expect(answer.body?.code).not.toBe("botmail_confined");
  }, 120_000);
});

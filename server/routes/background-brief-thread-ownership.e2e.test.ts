// Feedback on a wake names its message by thread and message id in the body.
// Two people on an organization server: one answers on a bot of their own
// while naming a message of the other person's conversation. One person with
// two bots: a card about one bot sits in the conversation of the other, and
// Today and the chat rate it on the bot the card names.
import { expect, it } from "vitest";

import { startOrgServer } from "../testing/org-server-harness.ts";
import { seedThreadMessage } from "../testing/seed-thread-message.ts";

const owner = { sub: "wake-owner-fixture", email: "ada@example.test", name: "Ada", preferred_username: "ada", role: "admin" } as const;
const other = { sub: "wake-other-fixture", email: "beck@example.test", name: "Beck", preferred_username: "beck", role: "employee" } as const;

type Bot = { id: string; name: string; threadId: string };
type Row = { id: string; attention?: { feedback?: string }; routineRun?: { feedback?: string } };
type TodayEntry = { threadId: string; requestId: string; botId: string; message?: { attention?: { botId?: string } } };

/** A "needs you" card about `about`, as a bot's work leaves it in a conversation. */
const attention = (about: Bot, text: string) => ({ kind: "question", botId: about.id, botName: about.name, threadId: about.threadId, items: [{ text }] });

/** A routine run's row with an attention card about `about` (the legacy shape:
 * the run reports into the conversation that made the routine). */
const runRow = (about: Bot, text: string) => (id: string) => ({
  kind: "routine.run", text,
  routineRun: { runId: `run-${id}`, routineId: `routine-${id}`, routineName: "Morning check", status: "completed", summary: text },
  attention: { ...attention(about, text), kind: "human", routineRunId: `run-${id}`, routineName: "Morning check" },
});

it.skipIf(process.platform === "win32")("feedback on a wake reads a message only in a conversation the caller may answer in, about that bot", async () => {
  const org = await startOrgServer({ user: owner, directory: [owner, other] });
  try {
    const { api, signIn } = org;
    let a = await signIn(owner);
    let b = await signIn(other);
    const scout = (await api("POST", "/api/bots", a, { name: "Scout" })).body.bot as Bot;
    const helper = (await api("POST", "/api/bots", a, { name: "Helper" })).body.bot as Bot;
    const mineBot = (await api("POST", "/api/bots", b, { name: "Mine" })).body.bot as Bot;

    await org.kill("SIGTERM");
    // in the owner's conversation: a run's card about the owner's own bot, and
    // a card that names the OTHER person's bot (a shared bot that asked there)
    const theirsRun = seedThreadMessage(org.home, scout.threadId, runRow(scout, "The harbor survey is due on the ninth"));
    const theirsAboutMine = seedThreadMessage(org.home, scout.threadId, () => ({ text: "The ferry timetable changed", attention: attention(mineBot, "The ferry timetable changed") }));
    // a teammate's question, as postInputRequest writes it into the requester's conversation
    const question = seedThreadMessage(org.home, scout.threadId, () => ({
      kind: "activity", from: { botId: helper.id, name: helper.name },
      tool: { name: `${helper.name} needs your input: Which pier does the survey start from?`, ok: true },
      inputRequest: { botId: helper.id, threadId: helper.threadId, botName: helper.name, title: "Survey", question: "Which pier does the survey start from?" },
      threadRef: { botId: helper.id, threadId: helper.threadId, title: "Survey" },
    }));
    // a legacy routine run of the teammate, reported into the requester's conversation
    const teammateRun = seedThreadMessage(org.home, scout.threadId, runRow(helper, "The tide table needs your signature"));
    const plain = seedThreadMessage(org.home, scout.threadId, () => ({ text: "The buoy count is forty" }));
    const mine = seedThreadMessage(org.home, mineBot.threadId, () => ({ text: "Remind me about the lighthouse visit", attention: attention(mineBot, "Remind me about the lighthouse visit") }));
    await org.start();
    a = await signIn(owner);
    b = await signIn(other);

    const memoryOf = async (auth: typeof a, bot: Bot) => JSON.stringify((await api("GET", `/api/bots/${bot.id}/memory`, auth)).body);
    const rowsOf = async (auth: typeof a, bot: Bot) => (await api("GET", `/api/threads/${bot.threadId}/messages`, auth)).body.messages as Row[];
    const rate = (auth: typeof a, bot: Bot, threadId: string, messageId: string, choice = "less") =>
      api("POST", `/api/bots/${bot.id}/background-brief/wake/feedback`, auth, { choice, topic: "attention", threadId, messageId });

    // the other person, on THEIR bot, names the owner's conversation and rows
    for (const messageId of [theirsRun, theirsAboutMine, question]) {
      const foreign = await rate(b, mineBot, scout.threadId, messageId);
      expect.soft(foreign.status, JSON.stringify(foreign.body)).toBe(404);
      expect.soft(foreign.body.error).toBe("no such message");
      expect.soft(JSON.stringify(foreign.body)).not.toMatch(/harbor|ferry|pier/);
    }
    expect.soft(await memoryOf(b, mineBot)).not.toMatch(/harbor survey|ferry timetable|pier/);
    const untouched = await rowsOf(a, scout);
    expect.soft(untouched.find((row) => row.id === theirsRun)?.routineRun, "the owner still has the run's row").toBeTruthy();
    expect.soft(untouched.find((row) => row.id === theirsRun)?.routineRun?.feedback).toBeUndefined();
    expect.soft(untouched.find((row) => row.id === theirsAboutMine)?.attention, "the owner still has the card").toBeTruthy();
    expect.soft(untouched.find((row) => row.id === theirsAboutMine)?.attention?.feedback).toBeUndefined();

    // a message of their own conversation is taken as before
    const own = await rate(b, mineBot, mineBot.threadId, mine, "up");
    expect(own.status, JSON.stringify(own.body)).toBe(200);
    expect(await memoryOf(b, mineBot)).toContain("lighthouse visit");
    expect((await rowsOf(b, mineBot)).find((row) => row.id === mine)?.attention?.feedback).toBe("up");

    // one person, two bots: Today lists the teammate's question under the
    // conversation that holds it, with the asking bot on the card, and the
    // client rates it on the asking bot while naming that conversation
    const today = (await api("GET", "/api/approvals?waiting=1", a)).body.pending as TodayEntry[];
    const entry = today.find((item) => item.requestId === `attention:${question}`);
    expect(entry, JSON.stringify(today)).toBeTruthy();
    expect(entry!.threadId).toBe(scout.threadId);
    expect(entry!.botId).toBe(scout.id);
    expect(entry!.message?.attention?.botId).toBe(helper.id);
    const asked = await api("POST", `/api/bots/${entry!.message!.attention!.botId}/background-brief/wake/feedback`, a,
      { choice: "less", topic: "attention", threadId: entry!.threadId, messageId: entry!.requestId.slice("attention:".length) });
    expect(asked.status, JSON.stringify(asked.body)).toBe(200);
    expect(asked.body).toMatchObject({ ok: true, choice: "less", topic: "attention" });

    // the legacy routine run of the teammate, rated on the run's bot from the
    // requester's conversation: taken, and kept on the row
    const ran = await rate(a, helper, scout.threadId, teammateRun, "down");
    expect(ran.status, JSON.stringify(ran.body)).toBe(200);
    expect((await rowsOf(a, scout)).find((row) => row.id === teammateRun)?.routineRun?.feedback).toBe("down");
    expect(await memoryOf(a, helper)).toContain("tide table");

    // a row of that conversation that is not about the bot in the address stays refused
    for (const messageId of [plain, theirsRun]) {
      const elsewhere = await rate(a, helper, scout.threadId, messageId);
      expect.soft(elsewhere.status, JSON.stringify(elsewhere.body)).toBe(404);
    }
    expect.soft(await memoryOf(a, helper)).not.toMatch(/buoy count|harbor survey/);
  } finally {
    await org.close();
  }
}, 120_000);

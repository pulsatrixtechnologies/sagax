// Marking a question handled names its bot, thread and message in the body.
// Two people on an organization server: one settles on a bot of their own
// while naming a question that waits in the other person's conversation.
import { expect, it } from "vitest";

import { startOrgServer } from "../testing/org-server-harness.ts";
import { seedThreadMessage } from "../testing/seed-thread-message.ts";

const owner = { sub: "handled-owner-fixture", email: "ada@example.test", name: "Ada", preferred_username: "ada", role: "admin" } as const;
const other = { sub: "handled-other-fixture", email: "beck@example.test", name: "Beck", preferred_username: "beck", role: "employee" } as const;

type Bot = { id: string; name: string; threadId: string };

/** A "has a question for you" row as a bot's work leaves it. */
function seedQuestion(home: string, bot: Bot, text: string): string {
  return seedThreadMessage(home, bot.threadId, (id) => ({
    text, attention: { kind: "question", botId: bot.id, botName: bot.name, threadId: bot.threadId, sourceMessageId: id, items: [{ text }] },
  }));
}

it.skipIf(process.platform === "win32")("a question is marked handled only in a conversation of the bot named with it", async () => {
  const org = await startOrgServer({ user: owner, directory: [owner, other] });
  try {
    const { api, signIn } = org;
    let a = await signIn(owner);
    let b = await signIn(other);
    const botA = (await api("POST", "/api/bots", a, { name: "Scout" })).body.bot as Bot;
    const botB = (await api("POST", "/api/bots", b, { name: "Mine" })).body.bot as Bot;
    const helper = (await api("POST", "/api/bots", a, { name: "Helper" })).body.bot as Bot;

    await org.kill("SIGTERM");
    // a teammate's question, as it is written into the conversation the work started in: the row sits in one bot's
    // conversation and names the asking bot, another bot of the same person
    const asked = seedThreadMessage(org.home, botA.threadId, () => ({
      kind: "activity", from: { botId: helper.id, name: helper.name },
      tool: { name: `${helper.name} needs your input: Which pier does the survey start from?`, ok: true },
      inputRequest: { botId: helper.id, threadId: helper.threadId, botName: helper.name, title: "Survey", question: "Which pier does the survey start from?" },
      threadRef: { botId: helper.id, threadId: helper.threadId, title: "Survey" },
    }));
    const theirs = seedQuestion(org.home, botA, "Should the harbor survey go out on the ninth?");
    const mine = seedQuestion(org.home, botB, "Should the lighthouse visit move to Friday?");
    await org.start();
    a = await signIn(owner);
    b = await signIn(other);

    const waitingOf = async (auth: typeof a) => {
      const list = await api("GET", "/api/approvals?waiting=1", auth);
      expect(list.status, JSON.stringify(list.body)).toBe(200);
      return JSON.stringify(list.body);
    };
    // the fixture is a real waiting row: each person's Today lists their own, never the other's
    expect(await waitingOf(a)).toContain("harbor survey");
    expect(await waitingOf(b)).toContain("lighthouse visit");
    expect(await waitingOf(b)).not.toContain("harbor survey");

    // the other person, on THEIR bot, names the owner's conversation and question
    for (const how of [{ skip: true }, { answered: true, answer: "Send it now" }, {}]) {
      const foreign = await api("POST", "/api/approvals/handled", b, { botId: botB.id, threadId: botA.threadId, messageId: theirs, ...how });
      expect.soft(foreign.status, JSON.stringify(foreign.body)).toBe(404);
      expect.soft(foreign.body.error).toBe("no such card");
    }
    expect.soft(await waitingOf(a)).toContain("harbor survey");
    const rows = (await api("GET", `/api/threads/${botA.threadId}/messages`, a)).body.messages as Array<{ id: string; attention?: { handledAt?: number } }>;
    const row = rows.find((entry) => entry.id === theirs);
    expect.soft(row?.attention, "the owner still sees the question").toBeTruthy();
    expect.soft(row?.attention?.handledAt).toBeUndefined();
    expect.soft(JSON.stringify(rows)).not.toContain("skipped this without answering");
    expect.soft(JSON.stringify(rows)).not.toContain("marked this handled");

    // one person, two bots: Today lists the teammate's question under the conversation that holds it, with the
    // asking bot on the card, and the client marks it handled with the entry's own bot and conversation
    const today = (await api("GET", "/api/approvals?waiting=1", a)).body.pending as Array<{ botId: string; threadId: string; requestId: string; message?: { attention?: { botId?: string } } }>;
    const entry = today.find((item) => item.requestId === `attention:${asked}`);
    expect(entry, JSON.stringify(today)).toBeTruthy();
    expect([entry!.botId, entry!.threadId, entry!.message?.attention?.botId]).toEqual([botA.id, botA.threadId, helper.id]);
    // the other person names it too, on their bot and on the asking bot: refused
    for (const botId of [botB.id, helper.id, botA.id]) {
      const foreign = await api("POST", "/api/approvals/handled", b, { botId, threadId: botA.threadId, messageId: asked });
      expect.soft(foreign.status, JSON.stringify(foreign.body)).toBe(404);
    }
    const crossBot = await api("POST", "/api/approvals/handled", a, { botId: entry!.botId, threadId: entry!.threadId, messageId: entry!.requestId.slice("attention:".length) });
    expect(crossBot.status, JSON.stringify(crossBot.body)).toBe(200);
    expect(await waitingOf(a)).not.toContain("Which pier");
    expect(await waitingOf(a)).toContain("harbor survey");

    // a question of their own conversation is settled as before
    const own = await api("POST", "/api/approvals/handled", b, { botId: botB.id, threadId: botB.threadId, messageId: mine });
    expect(own.status, JSON.stringify(own.body)).toBe(200);
    expect(await waitingOf(b)).not.toContain("lighthouse visit");
  } finally {
    await org.close();
  }
}, 120_000);

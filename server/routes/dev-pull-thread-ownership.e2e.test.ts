// Acting on a pull request names the conversation that opened it in the body.
// Two people on an organization server: one asks on a bot of their own while
// naming the other person's conversation.
import { expect, it } from "vitest";

import { startOrgServer } from "../testing/org-server-harness.ts";
import { seedThreadMessage } from "../testing/seed-thread-message.ts";

const owner = { sub: "pull-owner-fixture", email: "ada@example.test", name: "Ada", preferred_username: "ada", role: "admin" } as const;
const other = { sub: "pull-other-fixture", email: "beck@example.test", name: "Beck", preferred_username: "beck", role: "employee" } as const;

type Bot = { id: string; threadId: string };

/** The tool row a bot leaves when it opens pull request `number`. */
const seedPull = (home: string, bot: Bot, number: number, threadId = bot.threadId) => seedThreadMessage(home, threadId, () => ({
  kind: "tool", tool: { name: "Bash", ok: true, summary: "gh pr create --title \"Fix\"", output: `https://github.com/acme/app/pull/${number}\n` },
}));

it.skipIf(process.platform === "win32")("a pull request is looked for only in a conversation of the bot in the address", async () => {
  const org = await startOrgServer({ user: owner, directory: [owner, other] });
  try {
    const { api, signIn } = org;
    let a = await signIn(owner);
    let b = await signIn(other);
    const botA = (await api("POST", "/api/bots", a, { name: "Scout" })).body.bot as Bot;
    const botB = (await api("POST", "/api/bots", b, { name: "Mine" })).body.bot as Bot;
    // a second conversation of the bot (a task; a parallel task is made the same way, a thread of the bot)
    const side = await api("POST", `/api/bots/${botB.id}/tasks`, b, { title: "Side work" });
    expect(side.status, JSON.stringify(side.body)).toBe(201);
    const sideThread = side.body.task.threadId as string;
    expect(sideThread).not.toBe(botB.threadId);

    await org.kill("SIGTERM");
    seedPull(org.home, botA, 12);
    seedPull(org.home, botB, 34);
    seedPull(org.home, botB, 56, sideThread);
    await org.start();
    a = await signIn(owner);
    b = await signIn(other);
    const ask = (auth: typeof a, bot: Bot, threadId: string, number: number) =>
      api("POST", `/api/bots/${bot.id}/code/pull`, auth, { threadId, repo: "acme/app", number, action: "draft" });

    // the other person, on THEIR bot, names the owner's conversation: the
    // number it holds and a number it does not are answered the same
    const held = await ask(b, botB, botA.threadId, 12);
    const absent = await ask(b, botB, botA.threadId, 13);
    expect.soft(held.status, JSON.stringify(held.body)).toBe(404);
    expect.soft(held.body).toEqual({ error: "no such conversation" });
    expect.soft(absent.status, JSON.stringify(absent.body)).toBe(404);
    expect.soft(absent.body).toEqual(held.body);

    // their own conversation is read as before (no GitHub account connected here)
    const own = await ask(b, botB, botB.threadId, 34);
    expect(own.status, JSON.stringify(own.body)).toBe(403);
    expect(own.body.code).toBe("github_not_connected");
    expect((await ask(b, botB, botB.threadId, 35)).body.error).toBe("This conversation did not open that pull request.");
    // a pull request opened in another conversation of the bot is found there, and only there
    const inSide = await ask(b, botB, sideThread, 56);
    expect(inSide.status, JSON.stringify(inSide.body)).toBe(403);
    expect(inSide.body.code).toBe("github_not_connected");
    expect((await ask(b, botB, sideThread, 34)).body.error).toBe("This conversation did not open that pull request.");
    expect((await ask(a, botA, sideThread, 56)).body).toEqual({ error: "no such conversation" });
    // and so is the owner's
    expect((await ask(a, botA, botA.threadId, 12)).body.code).toBe("github_not_connected");
  } finally {
    await org.close();
  }
}, 120_000);

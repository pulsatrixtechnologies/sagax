// Feedback on a wake names its message by thread and message id in the body.
// Two people on an organization server: one answers on a bot of their own
// while naming a message of the other person's conversation.
import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";

import { startOrgServer } from "../testing/org-server-harness.ts";

const owner = { sub: "wake-owner-fixture", email: "ada@example.test", name: "Ada", preferred_username: "ada", role: "admin" } as const;
const other = { sub: "wake-other-fixture", email: "beck@example.test", name: "Beck", preferred_username: "beck", role: "employee" } as const;

it.skipIf(process.platform === "win32")("feedback on a wake reads a message only in a conversation of that bot", async () => {
  const org = await startOrgServer({ user: owner, directory: [owner, other] });
  try {
    const { api, signIn } = org;
    const a = await signIn(owner);
    const b = await signIn(other);
    const botA = (await api("POST", "/api/bots", a, { name: "Scout" })).body.bot as { id: string; threadId: string };
    const botB = (await api("POST", "/api/bots", b, { name: "Mine" })).body.bot as { id: string; threadId: string };
    const said = await api("POST", `/api/bots/${botA.id}/messages`, a, { threadId: botA.threadId, sendId: randomUUID(), text: "The harbor survey is due on the ninth" });
    expect(said.status, JSON.stringify(said.body)).toBe(202);
    const mine = await api("POST", `/api/bots/${botB.id}/messages`, b, { threadId: botB.threadId, sendId: randomUUID(), text: "Remind me about the lighthouse visit" });
    expect(mine.status, JSON.stringify(mine.body)).toBe(202);
    const memoryOf = async () => JSON.stringify((await api("GET", `/api/bots/${botB.id}/memory`, b)).body);

    // the other person, on THEIR bot, names the owner's conversation and message
    const foreign = await api("POST", `/api/bots/${botB.id}/background-brief/wake/feedback`, b, { choice: "up", topic: "heartbeat", threadId: botA.threadId, messageId: said.body.message.id });
    expect.soft(foreign.status, JSON.stringify(foreign.body)).toBe(404);
    expect.soft(foreign.body.error).toBe("no such message");
    expect.soft(await memoryOf()).not.toContain("harbor survey");

    // a message of their own conversation is taken as before
    const own = await api("POST", `/api/bots/${botB.id}/background-brief/wake/feedback`, b, { choice: "up", topic: "heartbeat", threadId: botB.threadId, messageId: mine.body.message.id });
    expect(own.status, JSON.stringify(own.body)).toBe(200);
    expect(await memoryOf()).toContain("lighthouse visit");
  } finally {
    await org.close();
  }
}, 120_000);

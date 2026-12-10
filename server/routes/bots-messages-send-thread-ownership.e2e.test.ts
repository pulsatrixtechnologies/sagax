// A send names its thread in the body, and the access check of the route is
// about the bot in the address. Two people on an organization server: one
// posts to a bot of their own while naming the other person's thread.
import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";

import { startOrgServer } from "../testing/org-server-harness.ts";

const owner = { sub: "send-owner-fixture", email: "ada@example.test", name: "Ada", preferred_username: "ada", role: "admin" } as const;
const other = { sub: "send-other-fixture", email: "beck@example.test", name: "Beck", preferred_username: "beck", role: "employee" } as const;

it.skipIf(process.platform === "win32")("a send acts only in a thread of the bot in the address", async () => {
  const org = await startOrgServer({ user: owner, directory: [owner, other] });
  try {
    const { api, signIn } = org;
    const a = await signIn(owner);
    const b = await signIn(other);
    const made = await api("POST", "/api/bots", a, { name: "Scout" });
    expect(made.status).toBe(201);
    const botA = made.body.bot as { id: string; threadId: string };
    const madeB = await api("POST", "/api/bots", b, { name: "Mine" });
    expect(madeB.status).toBe(201);
    const botB = madeB.body.bot as { id: string; threadId: string };

    // the owner sets a goal in their own conversation
    const goal = await api("POST", `/api/bots/${botA.id}/messages`, a, { threadId: botA.threadId, sendId: randomUUID(), text: "/goal Draft the harbor survey" });
    expect(goal.status, JSON.stringify(goal.body)).toBe(202);
    const ownStatus = await api("POST", `/api/bots/${botA.id}/messages`, a, { threadId: botA.threadId, sendId: randomUUID(), text: "/goal status" });
    expect(ownStatus.status, JSON.stringify(ownStatus.body)).toBe(200);
    expect(ownStatus.body.message.tool.soloGoal.goal).toBe("Draft the harbor survey");

    // control: the other person cannot read that conversation
    expect((await api("GET", `/api/threads/${botA.threadId}/messages`, b)).status).toBe(404);
    const rowsOf = async () => ((await api("GET", `/api/threads/${botA.threadId}/messages`, a)).body.messages as Array<{ id: string; sender?: { name?: string }; feedback?: unknown; tool?: { soloGoal?: { status?: string } } }>);
    const idsBefore = (await rowsOf()).map((row) => row.id);
    // every goal answer is a row carrying the goal (a status asked by anyone writes one)
    const goalRows = async () => (await rowsOf()).filter((row) => row.tool?.soloGoal).length;
    const goalRowsBefore = await goalRows();
    expect(goalRowsBefore).toBeGreaterThan(0);

    // the other person posts to THEIR bot, naming the owner's conversation
    const sends: Array<[string, Record<string, unknown>]> = [
      ["goal status", { text: "/goal status" }],
      ["goal stop", { text: "/goal stop" }],
      ["feedback", { text: "/feedback The page froze" }],
    ];
    for (const [label, body] of sends) {
      const sent = await api("POST", `/api/bots/${botB.id}/messages`, b, { threadId: botA.threadId, sendId: randomUUID(), ...body });
      expect.soft(sent.status, `${label}: ${JSON.stringify(sent.body)}`).toBe(409);
      expect.soft(sent.body.error, label).toBe("the bot switched tasks before it could receive the message");
      expect.soft(JSON.stringify(sent.body), label).not.toContain("harbor survey");
    }

    // nothing was written into the owner's conversation, and their goal still works
    const added = (await rowsOf()).filter((row) => !idsBefore.includes(row.id) && (row.sender?.name === "Beck" || row.feedback !== undefined || row.tool?.soloGoal?.status === "stopped"));
    expect.soft(added).toEqual([]);
    expect.soft(await goalRows(), "no goal row written by the other person's sends").toBe(goalRowsBefore);
    const stillSet = await api("POST", `/api/bots/${botA.id}/messages`, a, { threadId: botA.threadId, sendId: randomUUID(), text: "/goal status" });
    expect.soft(stillSet.body.message.tool.soloGoal).toMatchObject({ goal: "Draft the harbor survey" });
    expect.soft(stillSet.body.message.tool.soloGoal.status).not.toBe("stopped");

    // the same person in their own conversation is answered as before
    const mine = await api("POST", `/api/bots/${botB.id}/messages`, b, { threadId: botB.threadId, sendId: randomUUID(), text: "/goal status" });
    expect(mine.status, JSON.stringify(mine.body)).toBe(200);
    expect(mine.body.message.tool.soloGoal).toEqual({ status: "none" });
  } finally {
    await org.close();
  }
}, 120_000);

// Two people on an organization server: a member who names another person's thread and quiz row gets nothing and changes nothing.
import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { startOrgServer } from "../testing/org-server-harness.ts";
import { mintInternalCapability } from "../testing/internal-capability.ts";

const owner = { sub: "quiz-owner-fixture", email: "ada@example.test", name: "Ada", preferred_username: "ada", role: "admin" } as const;
const other = { sub: "quiz-other-fixture", email: "beck@example.test", name: "Beck", preferred_username: "beck", role: "employee" } as const;

it("a member cannot press, read or grade another person's quiz", async () => {
  const key = "isolated-quiz-review-fixture";
  const org = await startOrgServer({ user: owner, directory: [owner, other], env: { SAGAX_TEST_INTERNAL_CAPABILITY_KEY: key } });
  try {
    const { api, signIn, base } = org;
    const a = await signIn(owner);
    const b = await signIn(other);
    const made = await api("POST", "/api/bots", a, { name: "Scout" });
    expect(made.status).toBe(201);
    const botA = made.body.bot as { id: string; threadId: string };
    const madeB = await api("POST", "/api/bots", b, { name: "Mine" });
    expect(madeB.status).toBe(201);
    const botB = madeB.body.bot as { id: string; threadId: string };
    const capability = await mintInternalCapability(base, key, { botId: botA.id, threadId: botA.threadId, kind: "agents", depth: 0 });
    const widget = { type: "Card", presentation: "quiz", title: "Geography", questions: [
      { question: "Largest ocean?", options: ["Atlantic", "Pacific", "Indian"], answer: 1, explanation: "Secretly the widest." },
      { question: "Smallest continent?", options: ["Europe", "Australia"], answer: 1 },
    ] };
    const shown = await fetch(base + "/api/internal/options-card", { method: "POST",
      headers: { origin: base, "content-type": "application/json", authorization: `Bearer ${capability}` }, body: JSON.stringify({ tool: "show_widget", widget }) });
    const shownBody = await shown.json() as { messageId: string };
    expect(shown.status, JSON.stringify(shownBody)).toBe(201);
    const messageId = shownBody.messageId;

    // control: the other person cannot read that thread, the owner can
    const readByOther = await api("GET", `/api/threads/${botA.threadId}/messages`, b);
    expect(readByOther.status).toBe(404);
    const ownerBefore = await api("GET", `/api/threads/${botA.threadId}/messages`, a);
    expect(ownerBefore.status).toBe(200);
    const rowBefore = ownerBefore.body.messages.find((row: { id: string }) => row.id === messageId);
    expect(rowBefore.widget.root).toMatchObject({ step: 0, answers: [] });

    // the other person posts to THEIR bot, naming the owner's thread and quiz row
    const attempts: Array<[string, unknown]> = [];
    for (const [label, botId] of [["own bot", botB.id], ["owner's bot", botA.id]] as const) {
      const press = await api("POST", `/api/bots/${botId}/messages`, b, { threadId: botA.threadId, sendId: randomUUID(),
        widgetAction: { messageId, ref: "answer", rev: 0, values: { question: "0", choice: "0" } } });
      attempts.push([label, press]);
    }
    const ownerAfter = await api("GET", `/api/threads/${botA.threadId}/messages`, a);
    const rowAfter = ownerAfter.body.messages.find((row: { id: string }) => row.id === messageId);
    const byLabel = Object.fromEntries(attempts) as Record<string, { status: number; body: { error?: string } }>;
    // their own bot, naming a thread that is not theirs: refused, and the quiz is not opened
    expect(byLabel["own bot"].status).toBe(403);
    expect(byLabel["own bot"].body.error).toBe("the bot switched tasks before it could receive the message");
    expect(byLabel["owner's bot"].status, "a bot they cannot see").toBeGreaterThanOrEqual(400);
    for (const [label, press] of attempts as Array<[string, { status: number; body: unknown }]>) {
      expect(JSON.stringify(press.body), label).not.toContain("Largest ocean");
      expect(JSON.stringify(press.body), label).not.toContain("Secretly the widest");
    }
    expect(rowAfter.widget.root).toMatchObject({ step: 0, answers: [] });
  } finally {
    await org.close();
  }
}, 120_000);

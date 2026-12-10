import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { launchVerificationServer } from "../../scripts/control-omb.ts";
import type { WireMessage } from "../../shared/wire.ts";
import { mintInternalCapability } from "../testing/internal-capability.ts";

it("keeps the quiz on the server: no right answer sent early, answers kept, no second answer", async () => {
  const key = "isolated-quiz-capability-fixture";
  const fixture = await launchVerificationServer({ SAGAX_TEST_INTERNAL_CAPABILITY_KEY: key });
  try {
    const url = fixture.info.url;
    const api = async <T = unknown>(method: string, path: string, status: number, body?: unknown, capability?: string) => {
      const response = await fetch(url + path, {
        method, headers: { origin: url, "content-type": "application/json", ...(capability ? { authorization: `Bearer ${capability}` } : {}) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      const data = await response.json() as T;
      expect(response.status, `${method} ${path}: ${JSON.stringify(data)}`).toBe(status);
      return data;
    };
    const { bot } = await api<{ bot: { id: string; threadId: string } }>("POST", "/api/bots", 201, { name: "Scout" });
    const thread = bot.threadId;
    const capability = await mintInternalCapability(url, key, { botId: bot.id, threadId: thread, kind: "agents", depth: 0 });
    const widget = {
      type: "Card", presentation: "quiz", title: "Geography",
      questions: [
        { question: "Largest ocean?", options: ["Atlantic", "Pacific", "Indian"], answer: 1, explanation: "Secretly the widest." },
        { question: "Smallest continent?", options: ["Europe", "Australia"], answer: 1 },
      ],
    };
    const { messageId } = await api<{ messageId: string }>("POST", "/api/internal/options-card", 201, { tool: "show_widget", widget }, capability);
    await api("POST", "/api/internal/options-card", 409, { tool: "update_widget", widget_id: messageId, widget }, capability);
    await api("POST", "/api/internal/options-card", 400, { tool: "show_widget", widget: { ...widget, questions: [{ question: "?", options: ["a", "b"], answer: 5 }] } }, capability);
    const transcript = async () => (await api<{ messages: WireMessage[] }>("GET", `/api/threads/${thread}/messages`, 200)).messages;
    const press = (ref: string, values: Record<string, string>, sendId: string, status = 200) =>
      api<{ widgetMessage: WireMessage }>("POST", `/api/bots/${bot.id}/messages`, status, { threadId: thread, sendId, widgetAction: { messageId, ref, rev: 0, values } });

    const id = Object.fromEntries(["s1", "s2", "s3", "s4", "s5"].map((name) => [name, randomUUID()]));
    const before = JSON.stringify(await transcript());
    expect(before).toContain("Largest ocean?");
    expect(before).not.toContain("Secretly the widest");
    expect(before).not.toContain('"quiz":');

    const wrong = await press("answer", { question: "0", choice: "0" }, id.s1);
    expect(wrong.widgetMessage.widget?.root).toMatchObject({ step: 0, answers: [{ choice: 0, right: 1, correct: false, explanation: "Secretly the widest." }] });
    expect(JSON.stringify(wrong)).not.toContain('"quiz":');
    expect(await press("answer", { question: "0", choice: "0" }, id.s1)).toEqual(wrong);
    await press("answer", { question: "0", choice: "1" }, id.s2, 409);
    await press("next", { question: "0" }, id.s3);

    // another device, or the app after a restart: the same read gives the same card
    const resumed = (await transcript()).find((row) => row.id === messageId);
    expect(resumed?.widget?.root).toMatchObject({ step: 1, answers: [{ choice: 0, correct: false }] });
    expect(JSON.stringify(resumed)).not.toContain('"quiz":');

    await press("answer", { question: "1", choice: "1" }, id.s4);
    const done = await press("next", { question: "1" }, id.s5);
    expect(done.widgetMessage.widget?.root).toMatchObject({ step: 2 });
    expect(done.widgetMessage.text).toBe("Quiz: Geography · Finished · Score 1/2");
    expect((await transcript()).some((row) => row.role === "user")).toBe(false);
  } finally {
    await fixture.close();
  }
}, 90_000);

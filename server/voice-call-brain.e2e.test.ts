// The call's brain through the real server (D-20261207-027): a bot on Auto
// that lives on the person's computer answers a spoken line with the
// person's own model server (a fake one on this machine, added as a model
// server the way Settings adds one), without the engine's turn and with no
// reasoning first (D-20261207-035); a line of code, or a script asked for
// (D-20261207-037), starts beside the call on the bot's usual model; a line
// that needs the person's data gets the local model's one sentence, then the
// usual model's answer (D-20261207-036); a model server that stops
// answering in time hands the line to the usual model (the fake Claude CLI),
// with no error in the conversation.
import { expect, it } from "vitest";

import { launchVerificationServer } from "../scripts/control-omb.ts";
import { startFakeLocalChat } from "./testing/fake-local-chat.ts";

const CALL_ID = "call-0123456789";

it("answers call lines with the person's local model, code beside, a lookup and a late model on the usual one", async () => {
  const model = await startFakeLocalChat({
    model: "nimbus-mini",
    reply: (body) => (/calendar/.test(String(body.messages?.at(-1)?.content)) ? "[look] Let me look at your calendar. You're free all afternoon." : "Oh, sure. Monday is clear."),
  });
  const server = await launchVerificationServer();
  try {
    const { url, logPath } = server.info;
    const api = async (method: string, path: string, body?: unknown, status?: number) => {
      const response = await fetch(`${url}${path}`, {
        method, headers: { "content-type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(15_000),
      });
      const result = await response.json() as any;
      if (status !== undefined) expect(response.status, `${method} ${path}: ${JSON.stringify(result)}`).toBe(status);
      return result;
    };
    // the person's model server on this computer
    const added = await api("POST", "/api/instances/openai-compat-servers", { displayName: "Nimbus", url: model.url, key: "nimbus-local-key" });
    const serverId = String(added.instanceId ?? added.server?.instanceId ?? "");
    expect(serverId).not.toBe("");
    const bot = (await api("POST", "/api/bots", { name: "Quasar" }, 201)).bot;
    const thread = bot.threadId as string;
    const mine = (await api("GET", "/api/bots")).bots.find((entry: any) => entry.id === bot.id);
    await api("PATCH", `/api/bots/${bot.id}`, { modelSelection: { ...mine.modelSelection, auto: true } });
    // the server's model list is read in the background
    await expect.poll(() => model.listed(), { timeout: 20_000 }).toBeGreaterThan(0);
    // the list it read becomes the engine's own a moment after the answer
    await new Promise((resolve) => setTimeout(resolve, 250));
    await api("POST", `/api/bots/${bot.id}/voice/call`, { threadId: thread, callId: CALL_ID, state: "start" });
    const messages = async () => (await api("GET", `/api/threads/${thread}/messages?limit=200`)).messages as any[];
    const say = (index: number, text: string) => api("POST", `/api/bots/${bot.id}/messages`, {
      threadId: thread, text, sendId: `send-${index}-0000000000`, voiceCall: { callId: CALL_ID, utteranceId: `utt-000000${index}` },
    }, 202);

    // 1. a spoken line: the local model answers, the reply names it
    const first = await say(1, "is Monday free");
    expect(first.message).toMatchObject({ role: "user", text: "is Monday free" });
    const answerTo = async (id: string) => (await messages()).find((row) => row.role === "bot" && row.kind === "text" && row.requestMessageId === id);
    await expect.poll(async () => (await answerTo(first.message.id))?.text, { timeout: 10_000 }).toBe("Oh, sure. Monday is clear.");
    const reply = await answerTo(first.message.id);
    expect(reply).toMatchObject({ requestMessageId: first.message.id, turnRun: { instanceId: serverId, model: "nimbus-mini", effort: "none" } });
    expect(model.requests).toHaveLength(1);
    expect(model.requests[0]).toMatchObject({ reasoning_effort: "none" });
    expect(model.requests[0]!.messages!.at(-1)).toEqual({ role: "user", content: "is Monday free" });
    // the conversation read busy while it answered, and is free again (the call's page waits for that)
    await expect.poll(async () => (await api("GET", "/api/bots")).bots.find((entry: any) => entry.id === bot.id)?.busy, { timeout: 5_000 }).toBe(false);
    await expect.poll(async () => (await import("node:fs")).readFileSync(logPath, "utf8"), { timeout: 5_000 })
      .toMatch(/\[voice-latency\] utt=utt-0000001 received->dispatch \d+ms dispatch->engine \d+ms \(warm\)/);

    // 2. a line of code: beside the call, on the usual model
    const beside = await say(2, "can you fix the bug in the login page code");
    expect(beside.parallel?.threadId).toBeTruthy();
    expect(model.requests).toHaveLength(1);
    await expect.poll(async () => (await messages()).some((row) => row.parallelTask?.role === "card" && row.parallelTask?.besideCall === true), { timeout: 10_000 }).toBe(true);

    // 2b. a script asked for: beside the call too (D-20261207-037)
    const script = await say(4, "écris-moi un script qui sauvegarde mes documents");
    expect(script.parallel?.threadId).toBeTruthy();
    expect(model.requests).toHaveLength(1);

    // 2c. a line that needs the person's data: the local model's one sentence,
    // never what it made up after it, then the usual model's answer (D-20261207-036)
    const lookup = await say(5, "what's on my calendar this afternoon");
    const answersTo = async (id: string) => (await messages()).filter((row) => row.role === "bot" && row.kind === "text" && row.requestMessageId === id);
    await expect.poll(async () => (await answersTo(lookup.message.id)).length, { timeout: 30_000 }).toBe(2);
    const [looking, usual] = await answersTo(lookup.message.id);
    expect(looking).toMatchObject({ text: "Let me look at your calendar.", turnRun: { instanceId: serverId } });
    expect(usual.turnRun?.instanceId).not.toBe(serverId);
    expect((await messages()).some((row) => /free all afternoon|\[look\]/.test(String(row.text ?? "")))).toBe(false);
    expect(model.requests).toHaveLength(2);
    await expect.poll(async () => (await api("GET", "/api/bots")).bots.find((entry: any) => entry.id === bot.id)?.busy, { timeout: 10_000 }).toBe(false);

    // 3. the model server is late: the usual model takes the line, no error row
    model.options.firstPieceMs = 4_000;
    const late = await say(3, "and Tuesday");
    await expect.poll(async () => (await answerTo(late.message.id))?.turnRun?.instanceId, { timeout: 30_000 }).not.toBe(undefined);
    expect((await answerTo(late.message.id))?.turnRun?.instanceId).not.toBe(serverId);
    const rows = await messages();
    expect(rows.filter((row) => row.role === "user" && row.text === "and Tuesday")).toHaveLength(1);
    expect(rows.some((row) => row.kind === "activity" && /^error/i.test(String(row.tool?.name ?? "")))).toBe(false);
    expect((await import("node:fs")).readFileSync(logPath, "utf8")).toMatch(/\[call-brain\] \S+ utt=utt-0000003 no first word in 1200ms/);

    // A retry of an old change returns its receipt while the current
    // language survives both that retry and a refused send-id conflict.
    model.options.firstPieceMs = 0;
    await expect.poll(async () => (await api("GET", "/api/bots")).bots.find((entry: any) => entry.id === bot.id)?.busy, { timeout: 10_000 }).toBe(false);
    const french = await say(6, "Could you speak French?");
    expect(french.message.voiceCall.language).toBe("fr");
    const english = await say(7, "Switch to English.");
    expect(english.message.voiceCall.language).toBe("en");
    const send = (text: string, sendId: string, utteranceId: string, status: number) => api("POST", `/api/bots/${bot.id}/messages`, {
      threadId: thread, text, sendId, voiceCall: { callId: CALL_ID, utteranceId },
    }, status);
    const replay = await send("Could you speak French?", "send-retry-00000000", "utt-0000006", 202);
    expect(replay.message.id).toBe(french.message.id);
    await send("In French.", "send-7-0000000000", "utt-conflict", 409);
    const next = await say(8, "OK.");
    expect(next.message.voiceCall.language).toBe("en");
  } finally {
    await server.close();
    await model.close();
  }
}, 120_000);

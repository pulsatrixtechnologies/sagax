import { createServer, type ServerResponse } from "node:http";
import { afterEach, expect, it, vi } from "vitest";
import { OpenAICompatDriver, onThisNetwork } from "./openai-compat.ts";
import { recordEvents } from "../testing/events.ts";

it("checks only servers on this machine or network, never a cloud provider", () => {
  for (const url of ["http://127.0.0.1:11434/v1", "http://localhost:1234/v1", "http://[::1]:8080/v1", "http://192.168.1.20:11434/v1", "http://10.0.0.5/v1", "http://172.20.1.2/v1", "http://studio.local:1234/v1"]) {
    expect(onThisNetwork(url), url).toBe(true);
  }
  for (const url of ["https://openrouter.ai/api/v1", "https://api.together.xyz/v1", "http://172.32.0.1/v1", "not a url"]) {
    expect(onThisNetwork(url), url).toBe(false);
  }
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it.each(["json", "http-error", "truncated", "interrupt"] as const)("settles a real loopback %s response without hanging or reporting false success", async (mode) => {
  vi.stubEnv("SAGAX_OPENAI_COMPAT_IDLE_TIMEOUT_MS", "1000");
  // Loopback is a server on this network, so the wait these modes hold open —
  // a body that never arrives — runs inside the long local bound, not the chunk
  // limit (#5915). Both are kept short here so the turn still settles.
  vi.stubEnv("SAGAX_OPENAI_COMPAT_FIRST_BYTE_TIMEOUT_MS", "1500");
  let received!: () => void;
  const requestReceived = new Promise<void>((resolve) => { received = resolve; });
  const upstream = createServer((req, res) => {
    if (req.url === "/v1/models") {
      res.end(JSON.stringify({ data: [] }));
      return;
    }
    res.writeHead(mode === "http-error" ? 400 : 200, {
      "content-type": mode === "json" ? "application/json" : "text/event-stream",
    });
    res.flushHeaders();
    if (mode === "truncated") res.end('data: {"choices":[{"delta":{"content":"unfinished"}}]}\n\n');
    received();
  });
  await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  const address = upstream.address();
  if (!address || typeof address === "string") throw new Error("No fixture port");
  const inst = await OpenAICompatDriver.create({
    instanceId: `idle-${mode}`, displayName: "Loopback fixture", enabled: true,
    config: { url: `http://127.0.0.1:${address.port}/v1`, apiKeyEnv: "FIXTURE_KEY" },
    environment: { FIXTURE_KEY: "synthetic-not-a-secret" },
  });
  const recorder = recordEvents(inst.adapter);
  try {
    if (mode === "json") {
      await expect(inst.generateText!("fixture")).rejects.toMatchObject({ name: "AbortError" });
    } else {
      await inst.adapter.sendTurn({ threadId: "fixture", text: "fixture" });
      await requestReceived;
      if (mode === "interrupt") await inst.adapter.interruptTurn("fixture");
      const done = await recorder.until((event) => event.type === "turn.completed", 5000);
      expect(done).toMatchObject({ ok: false });
      expect(inst.adapter.hasSession("fixture")).toBe(false);
      expect(recorder.events.some((event) => event.type === "item.completed")).toBe(false);
    }
  } finally {
    recorder.stop();
    await inst.dispose();
    upstream.closeAllConnections();
    await new Promise<void>((resolve) => upstream.close(() => resolve()));
  }
}, 10_000);

/** A local chat-completions server: `reply` writes the answer, so a test can
 * hold its first byte back the way the server's own queue does. */
async function localServerFixture(instanceId: string, reply: (res: ServerResponse) => void) {
  const upstream = createServer((req, res) => {
    if (req.url === "/v1/models") {
      res.end(JSON.stringify({ data: [] }));
      return;
    }
    reply(res);
  });
  await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  const address = upstream.address();
  if (!address || typeof address === "string") throw new Error("No fixture port");
  const inst = await OpenAICompatDriver.create({
    instanceId, displayName: "Local fixture", enabled: true,
    config: { url: `http://127.0.0.1:${address.port}/v1`, apiKeyEnv: "FIXTURE_KEY" },
    environment: { FIXTURE_KEY: "synthetic-not-a-secret" },
  });
  return {
    inst,
    async close() {
      await inst.dispose();
      upstream.closeAllConnections();
      await new Promise<void>((resolve) => upstream.close(() => resolve()));
    },
  };
}

it("gives a local server the time its queue takes before its first byte (#5915)", async () => {
  vi.stubEnv("SAGAX_OPENAI_COMPAT_IDLE_TIMEOUT_MS", "1000");
  // A gateway holding requests in front of the model servers, or a cold prompt
  // on a busy machine: nothing at all is sent for longer than the idle limit.
  const fixture = await localServerFixture("queue", (res) => {
    setTimeout(() => {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.flushHeaders();
      res.write('data: {"choices":[{"index":0,"delta":{"content":"here at last"}}]}\n\n');
      res.write('data: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\n');
      res.end("data: [DONE]\n\n");
    }, 1600);
  });
  const recorder = recordEvents(fixture.inst.adapter);
  try {
    const turn = fixture.inst.adapter.sendTurn({ threadId: "queue", text: "fixture" });
    const done = await recorder.until((event) => event.type === "turn.completed", 8000);
    expect(done, "a queued local server must not be cut off before its first byte").toMatchObject({ ok: true });
    expect(recorder.events.some((event) => event.type === "item.completed" && event.itemType === "assistant_text" && event.text === "here at last")).toBe(true);
    await turn;
  } finally {
    recorder.stop();
    await fixture.close();
  }
}, 20_000);

it("keeps its wait when a local server sends its headers before its body (#5915)", async () => {
  vi.stubEnv("SAGAX_OPENAI_COMPAT_IDLE_TIMEOUT_MS", "1000");
  // A pass-through in front of the model servers answers at once and then holds
  // the request in its own queue: the headers are there, the answer is not.
  // Watching the wait from the headers cut this turn at the chunk limit.
  const fixture = await localServerFixture("queued-body", (res) => {
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.flushHeaders();
    setTimeout(() => {
      res.write('data: {"choices":[{"index":0,"delta":{"content":"out of the gateway queue"}}]}\n\n');
      res.write('data: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\n');
      res.end("data: [DONE]\n\n");
    }, 1600);
  });
  const recorder = recordEvents(fixture.inst.adapter);
  try {
    const turn = fixture.inst.adapter.sendTurn({ threadId: "queued-body", text: "fixture" });
    const done = await recorder.until((event) => event.type === "turn.completed", 8000);
    expect(done, "headers alone do not start the chunk limit").toMatchObject({ ok: true });
    expect(recorder.events.some((event) => event.type === "item.completed" && event.itemType === "assistant_text" && event.text === "out of the gateway queue")).toBe(true);
    await turn;
  } finally {
    recorder.stop();
    await fixture.close();
  }
}, 20_000);

/** A hosted API: no server on this machine, only a fetch that answers late and
 * then holds the first byte of its body back the way a busy gateway does. */
async function hostedServerFixture(
  instanceId: string,
  clock: { requestedAt: number; headersAt: number; chatRequests: number },
  headersDelayMs: number,
) {
  vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    if (String(url).endsWith("/models")) return Response.json({ data: [] });
    clock.chatRequests += 1;
    clock.requestedAt = Date.now();
    await new Promise((resolve) => setTimeout(resolve, headersDelayMs));
    clock.headersAt = Date.now();
    // The body never starts. An aborted signal errors its read the way a server
    // closing the connection does, so the turn ends on the wait and not on a hang.
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        const signal = init?.signal;
        if (!signal) return;
        if (signal.aborted) controller.error(signal.reason);
        else signal.addEventListener("abort", () => controller.error(signal.reason), { once: true });
      },
    });
    return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
  }));
  const inst = await OpenAICompatDriver.create({
    instanceId, displayName: "Hosted fixture", enabled: true,
    config: { url: "https://hosted.example/v1", apiKeyEnv: "FIXTURE_KEY" },
    environment: { FIXTURE_KEY: "synthetic-not-a-secret" },
  });
  return { inst, async close() { await inst.dispose(); } };
}

it("keeps a hosted provider on the wait it had before its headers (#5915)", async () => {
  vi.stubEnv("SAGAX_OPENAI_COMPAT_IDLE_TIMEOUT_MS", "1000");
  vi.stubEnv("SAGAX_OPENAI_COMPAT_FIRST_BYTE_TIMEOUT_MS", "2000");
  // A hosted API is no one's machine on this network: its wait runs from the
  // moment the request leaves. A timer re-armed at the headers would end this
  // turn 1.9 s in, a local bound would end it at 2 s, and a wait restarted at
  // the request would end it at 1 s after the headers. It ends near 1 s.
  const clock = { requestedAt: 0, headersAt: 0, chatRequests: 0 };
  const fixture = await hostedServerFixture("hosted-headers", clock, 900);
  const recorder = recordEvents(fixture.inst.adapter);
  try {
    const turn = fixture.inst.adapter.sendTurn({ threadId: "hosted-headers", text: "fixture" });
    const done = await recorder.until((event) => event.type === "turn.completed", 8000);
    const endedAt = Date.now();
    expect(done, "a hosted answer that never starts still ends on the idle limit").toMatchObject({ ok: false });
    expect(clock.headersAt - clock.requestedAt, "the fixture really held its headers back").toBeGreaterThanOrEqual(800);
    expect(clock.headersAt, "the headers arrived before the wait ended").toBeLessThan(endedAt);
    expect(endedAt - clock.requestedAt, "the hosted wait ran its full limit, no more").toBeGreaterThanOrEqual(900);
    expect(endedAt - clock.requestedAt, "headers do not hand a hosted provider a fresh wait").toBeLessThan(1400);
    expect(clock.chatRequests, "the wait ends the turn, it does not send the request again").toBe(1);
    await turn;
  } finally {
    recorder.stop();
    await fixture.close();
  }
}, 20_000);

it("ends a local turn on a server that took the request and never answers (#5915)", async () => {
  vi.stubEnv("SAGAX_OPENAI_COMPAT_IDLE_TIMEOUT_MS", "1000");
  vi.stubEnv("SAGAX_OPENAI_COMPAT_FIRST_BYTE_TIMEOUT_MS", "1500");
  // The server accepted the connection and wrote nothing at all: no headers, no
  // body. Nobody is watching this turn to press Stop, so the long local bound
  // is what ends it and gives the engine slot back.
  const fixture = await localServerFixture("silent", () => {});
  const recorder = recordEvents(fixture.inst.adapter);
  const startedAt = Date.now();
  try {
    const turn = fixture.inst.adapter.sendTurn({ threadId: "silent", text: "fixture" });
    const done = await recorder.until((event) => event.type === "turn.completed", 8000);
    const waitedMs = Date.now() - startedAt;
    expect(done, "a local server that never answers must end the turn").toMatchObject({ ok: false });
    // The chunk limit (1000) is not what ended it: the long local bound was.
    expect(waitedMs, "the long local bound ends that wait, not the chunk limit").toBeGreaterThanOrEqual(1450);
    await turn;
  } finally {
    recorder.stop();
    await fixture.close();
  }
}, 20_000);

it("still ends a local answer that goes quiet after its first byte (#5915)", async () => {
  vi.stubEnv("SAGAX_OPENAI_COMPAT_IDLE_TIMEOUT_MS", "1000");
  // Guards the test above: what the idle limit bounds is the answer, not the queue.
  const fixture = await localServerFixture("stalled", (res) => {
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.flushHeaders();
    res.write('data: {"choices":[{"index":0,"delta":{"content":"only a start"}}]}\n\n');
  });
  const recorder = recordEvents(fixture.inst.adapter);
  try {
    const turn = fixture.inst.adapter.sendTurn({ threadId: "stalled", text: "fixture" });
    const done = await recorder.until((event) => event.type === "turn.completed", 8000);
    expect(done, "a local answer that stops mid-stream still ends on the idle limit").toMatchObject({ ok: false });
    await turn;
  } finally {
    recorder.stop();
    await fixture.close();
  }
}, 20_000);

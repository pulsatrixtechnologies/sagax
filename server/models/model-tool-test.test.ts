import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { describe, expect, it, vi } from "vitest";
import { OpenAICompatDriver } from "../drivers/openai-compat.ts";
import { testModelTools } from "./model-tool-test.ts";

describe("model tool test through a chat turn", () => {
  it.each(["passed", "noCall", "unused"])("recognizes %s with a real tool mount", async expected => {
    const offered: string[][] = [];
    let returned = "";
    const server = createServer(async (req, res) => {
      if (req.method === "GET") return res.end(JSON.stringify({ data: [{ id: "demo" }] }));
      let raw = "";
      for await (const part of req) raw += part;
      const body = JSON.parse(raw);
      const names = (body.tools ?? []).map((tool: { function: { name: string } }) => tool.function.name);
      offered.push(names);
      const result = body.messages.find((message: { role: string }) => message.role === "tool");
      if (result) returned = result.content;
      const call = expected !== "noCall" && !result && names.length === 1;
      const delta = call
        ? { tool_calls: [{ index: 0, id: "first", type: "function", function: { name: names[0], arguments: "{}" } }] }
        : { content: expected === "passed" ? `The word is ${returned}.` : "I do not know." };
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.end(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: call ? "tool_calls" : "stop" }] })}\n\ndata: [DONE]\n\n`);
    });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Missing test address");
    const instance = await OpenAICompatDriver.create({
      instanceId: randomUUID(), displayName: "Demo", enabled: true, environment: {},
      config: OpenAICompatDriver.decodeConfig({ url: `http://127.0.0.1:${address.port}/v1`, apiKeyEnv: "FIXTURE_UNUSED", allowNoKey: true, tools: true, model: "demo" }),
    });
    try {
      const called = vi.fn();
      const outcome = await testModelTools(instance.adapter, { threadId: randomUUID(), model: "demo" }, called);
      expect(offered[0]).toHaveLength(1);
      expect(outcome).toBe(expected);
      expect(called).toHaveBeenCalledTimes(expected === "noCall" ? 0 : 1);
      if (expected !== "noCall") expect(returned).toContain(called.mock.calls[0]![0]);
    } finally {
      await instance.dispose();
      server.closeAllConnections();
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });

  it("reports the driver's start timeout and unsubscribes", async () => {
    const stop = vi.fn();
    expect(await testModelTools({
      capabilities: { sessionModelSwitch: "unsupported" },
      sendTurn: async () => { throw new Error("Streaming idle timeout elapsed"); },
      onEvent: () => stop, respondToRequest: async () => "rejected",
    }, { threadId: randomUUID(), model: "demo" }, vi.fn())).toBe("timeout");
    expect(stop).toHaveBeenCalledOnce();
  });
});

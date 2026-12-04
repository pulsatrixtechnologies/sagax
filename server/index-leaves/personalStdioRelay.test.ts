import { Duplex } from "node:stream";
import { expect, it, vi } from "vitest";

import { Store } from "../store.ts";
import { createPersonalStdioRelay } from "./personalStdioRelay.ts";

it.each(["room", "direct"] as const)("posts the appropriate MCP startup detail in a %s conversation", async (conversation) => {
  const store = new Store(() => ({ instanceId: "demo", model: "demo" }));
  const bot = store.createBot({ name: "Nimbus" }, { seedMessages: false });
  const threadId = conversation === "room"
    ? store.createGroup("Demo room", [bot.id]).threadId
    : bot.tasks![0]!.threadId;
  const tail = "command not found: demo-bin";
  const relay = createPersonalStdioRelay({
    async stdioStream() {
      const stream = new Duplex({ read() {}, write(_chunk, _encoding, callback) { callback(); } });
      stream.once("end", () => stream.destroy());
      stream.push(`${JSON.stringify({ sagaxStdioEnded: true, exitCode: 127, stderr: tail })}\n`);
      stream.push(null);
      return stream;
    },
  }, store, () => "en");
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    await expect(relay.relay({
      principalId: "ada",
      botId: bot.id,
      threadId,
      server: "notes",
      spec: { argv: ["demo-bin"] },
      frame: { jsonrpc: "2.0", id: 1, method: "initialize", params: {} },
    })).rejects.toMatchObject({ code: "stopped" });

    const notice = store.messagesFor(threadId).at(-1);
    expect(notice).toMatchObject({ role: "bot", kind: "activity", tool: { ok: false } });
    expect(notice?.tool?.output).toContain("(exit code 127)");
    if (conversation === "room") {
      expect(notice?.tool?.output).not.toContain(tail);
      expect(notice?.tool?.output).not.toContain("Last error output");
    } else {
      expect(notice?.tool?.output).toContain(tail);
    }
  } finally {
    relay.stop();
    warn.mockRestore();
  }
});

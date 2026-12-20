import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { recordEvents } from "../../testing/events.ts";
import { QwenAgentDriver } from "./qwen.ts";

it.skipIf(process.platform === "win32")("finishes a turn during a burst of synchronous diagnostic writes", async () => {
  const home = mkdtempSync(join(tmpdir(), "pipe-"));
  const cli = join(home, "agent");
  writeFileSync(cli, `#!/usr/bin/env node
const fs = require("node:fs");
require("node:readline").createInterface({input:process.stdin}).on("line", line => {
  const {id, method} = JSON.parse(line);
  if (method === "session/prompt") {
    void process.stderr;
    const chunk = Buffer.alloc(8192, 10);
    for (let i = 0; i < 256; i++) fs.writeSync(2, chunk);
    console.log(JSON.stringify({jsonrpc:"2.0", method:"session/update", params:{sessionId:"pipe",
      update:{sessionUpdate:"agent_message_chunk", content:{type:"text", text:"done"}}}}));
  }
  const result = {protocolVersion:1, sessionId:"pipe", stopReason:"end_turn"};
  console.log(JSON.stringify({jsonrpc:"2.0", id, result}));
});`);
  chmodSync(cli, 0o755);
  const instance = await QwenAgentDriver.create({
    instanceId: "pipe", displayName: "Pipe", enabled: true,
    environment: { HOME: home, USERPROFILE: home }, config: { cli, fullAuto: false },
  });
  const events = recordEvents(instance.adapter);
  try {
    await instance.adapter.sendTurn({ threadId: "pipe", text: "go" });
    expect(await events.until(e => e.type === "turn.completed")).toMatchObject({ ok: true });
  } finally {
    events.stop();
    await instance.dispose();
    rmSync(home, { recursive: true, force: true });
  }
});

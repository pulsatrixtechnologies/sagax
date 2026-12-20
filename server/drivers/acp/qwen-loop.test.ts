import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { removeTempDir } from "../../testing/cleanup.ts";
import { recordEvents } from "../../testing/events.ts";
import { QwenAgentDriver } from "./qwen.ts";

it.each([false, true])("continues a Qwen tool loop only once (repeated %s)", async repeated => {
  const home = mkdtempSync(join(tmpdir(), "qwen-loop-"));
  const cli = join(home, "agent.mjs");
  const log = join(home, "prompts");
  writeFileSync(cli, `#!/usr/bin/env node
import { createInterface } from "node:readline";
import { appendFileSync } from "node:fs";
let count = 0;
const send = frame => console.log(JSON.stringify({ jsonrpc: "2.0", ...frame }));
createInterface({ input: process.stdin }).on("line", line => {
  const { id, method, params } = JSON.parse(line);
  if (id == null) return;
  if (method === "session/new") return send({ id, result: { sessionId: "demo" } });
  if (method !== "session/prompt") return send({ id, result: {} });
  appendFileSync(${JSON.stringify(log)}, JSON.stringify(params.prompt) + "\\n");
  if (++count <= ${repeated ? 2 : 1}) return send({ id, result: { stopReason: "tool_call_loop" } });
  send({ method: "session/update", params: { sessionId: "demo", update: {
    sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Done" },
  } } });
  send({ id, result: { stopReason: "end_turn" } });
});
`, { mode: 0o700 });
  const instance = await QwenAgentDriver.create({
    instanceId: "qwen-loop", displayName: "Qwen", enabled: true,
    environment: { HOME: home, USERPROFILE: home }, config: { cli, fullAuto: false },
  });
  const recorder = recordEvents(instance.adapter);
  try {
    await instance.adapter.sendTurn({ threadId: "demo", text: "original request", cwd: home });
    const done = await recorder.until(event => event.type === "turn.completed");
    const prompts = readFileSync(log, "utf8").trim().split("\n");
    expect(prompts).toHaveLength(2);
    expect(prompts[1]).not.toContain("original request");
    expect(done).toMatchObject({ ok: !repeated });
  } finally {
    recorder.stop();
    await instance.dispose();
    await removeTempDir(home);
  }
});

import { join } from "node:path";
import { tmpdir } from "node:os";
import { expect, it } from "vitest";
import { preSendRefusalKind } from "../../../shared/presend-refusal.ts";
import { recordEvents } from "../../testing/events.ts";
import { DevinAgentDriver } from "./devin.ts";

it.each(["exit", "spawn"])("marks a pre-dispatch %s failure as unsent", async (failure) => {
  const instance = await DevinAgentDriver.create({
    instanceId: "early-failure", displayName: "Devin", enabled: true,
    environment: {}, config: { cli: process.execPath, fullAuto: true },
  });
  const recorder = recordEvents(instance.adapter);
  try {
    const cwd = failure === "spawn" ? join(tmpdir(), "missing-acp-working-folder") : tmpdir();
    const { turnId } = await instance.adapter.sendTurn({ threadId: "early", text: "hi", cwd });
    const event = await recorder.until(e => e.type === "runtime.error" && e.turnId === turnId);
    if (event.type !== "runtime.error") throw new Error("Expected a runtime error");
    expect(preSendRefusalKind(event.message, event)).toBe("engine_not_ready");
  } finally {
    recorder.stop();
    await instance.dispose();
  }
});

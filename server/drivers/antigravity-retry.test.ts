import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { ensureDirs } from "../config.ts";
import { recordEvents } from "../testing/events.ts";
import { removeTempDir } from "../testing/cleanup.ts";
import { antigravityProfileDirectory } from "./antigravity-acp.ts";
import { AntigravityDriver } from "./antigravity.ts";

it.each([false, true])("retries a missing provider resource only before activity (output=%s)", async (output) => {
  ensureDirs();
  const dir = mkdtempSync(join(tmpdir(), "provider-retry-"));
  const cli = join(dir, "fake-runtime.ts");
  for (const file of [cli, join(dir, process.platform === "win32" ? "localharness_external.exe" : "localharness_external")]) {
    copyFileSync(new URL("../testing/fake-acp-cli.ts", import.meta.url), file);
    chmodSync(file, 0o755);
  }
  const instanceId = "provider-retry";
  const profile = join(antigravityProfileDirectory(instanceId), "antigravity-acp");
  mkdirSync(profile, { recursive: true });
  writeFileSync(join(profile, "acp_token.json"), "{}", { mode: 0o600 });
  const failure = join(dir, "error.json");
  const gate = join(dir, "release");
  const rpc = join(dir, "rpc.json");
  writeFileSync(failure, JSON.stringify({ code: -32603, message: "HTTP 404 NOT_FOUND: Requested entity was not found." }));
  const instance = await AntigravityDriver.create({
    instanceId, displayName: "Antigravity", enabled: true, config: { cli, fullAuto: false },
    environment: {
      FAKE_ACP_AUTH_METHOD: "oauth-personal", FAKE_ACP_MODELS: "demo", FAKE_ACP_MODES: "default,yolo,auto_edit",
      FAKE_ACP_RPC_FAILURE_FILE: failure, FAKE_ACP_RPC_FAILURE_WHILE_FILE: "1", FAKE_ACP_RPC_FAILURE_GATE: gate,
      FAKE_ACP_RPC_FAILURE_AFTER_OUTPUT: output ? "1" : "0", FAKE_ACP_RPC_DUMP: rpc,
    },
  });
  const recorder = recordEvents(instance.adapter);
  try {
    await instance.adapter.sendTurn({ threadId: "lookup", text: "hello", model: "demo", cwd: dir });
    await vi.waitFor(() => expect(readFileSync(rpc, "utf8")).toContain("session/prompt"), { timeout: 4000 });
    unlinkSync(failure);
    writeFileSync(gate, "");
    const done = await recorder.until((event) => event.type === "turn.completed");
    expect(done).toMatchObject({ ok: !output });
    expect(JSON.parse(readFileSync(rpc, "utf8")).filter((m: string) => m === "session/prompt")).toHaveLength(output ? 1 : 2);
  } finally {
    recorder.stop();
    await instance.dispose();
    await removeTempDir(dir);
  }
});

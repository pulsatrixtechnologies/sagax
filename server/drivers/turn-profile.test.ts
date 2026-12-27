import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { ensureDirs } from "../config.ts";
import * as procs from "../procs.ts";
import { confinedEngineTurn, confinementInput } from "../turns/unproven-turn.ts";
import { BUILT_IN_DRIVERS } from "./builtIn.ts";

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it.skipIf(process.platform !== "darwin")("passes the turn profile to every eligible adapter's local process", async () => {
  ensureDirs();
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
  const launch = vi.spyOn(procs, "spawnCli").mockImplementation(() => { throw new Error("end of probe"); });
  const cwd = mkdtempSync(join(tmpdir(), "demo-turn-"));
  const environment = Object.fromEntries(["XAI", "MISTRAL", "MINIMAX", "CEREBRAS", "GROQ", "META", "OPENAI_COMPAT"]
    .map(name => [name + "_API_KEY", "demo"]));
  try {
    for (const driver of BUILT_IN_DRIVERS) {
      const kind = driver.driverKind;
      const instance = await driver.create({
        instanceId: "demo-" + kind, displayName: "Demo", enabled: true, environment: { ...environment, HOME: cwd },
        config: { ...driver.defaultConfig(), cli: "/usr/bin/false" },
      });
      try {
        const mode = confinedEngineTurn(instance, true, true);
        if (mode === "refused") continue;
        launch.mockClear();
        await instance.adapter.sendTurn({
          threadId: "demo-" + kind, text: "hello", cwd, approvalMode: "ask", model: kind === "qwenAgent" ? undefined : "demo",
          ...confinementInput(mode, () => "demo"),
          integrations: { custom: { demo: { command: "/usr/bin/false", args: [], env: {} } } },
        }).catch(() => { /* the launch probe stops the turn */ });
        await expect.poll(() => launch.mock.calls.some(call => call[3] === "bot"), { timeout: 5000, message: kind }).toBe(true);
        for (const call of launch.mock.calls) if (call[3] === "bot") expect(call[4], kind).toContain("deny file-write*");
      } finally { await instance.dispose(); }
    }
  } finally { rmSync(cwd, { recursive: true, force: true }); }
}, 90_000);

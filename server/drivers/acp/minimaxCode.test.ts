import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeTempDir } from "../../testing/cleanup.ts";
import { recordEvents } from "../../testing/events.ts";
import { MinimaxCodeAgentDriver, MinimaxDeviceAuthController } from "./minimaxCode.ts";
import { expect, it, vi } from "vitest";
import { instanceConfigs } from "../../config.ts";
import { BUILT_IN_DRIVERS } from "../builtIn.ts";

it("offers minimaxCode without replacing a custom setup", () => {
  expect(instanceConfigs({}).minimaxCode?.driver).toBe("minimaxCodeAgent");
  expect(BUILT_IN_DRIVERS.find((driver) => driver.driverKind === "minimaxCodeAgent")?.decodeConfig({})).toMatchObject({ cli: "mcode" });
  expect(instanceConfigs({ instances: { minimaxCode: { driver: "customAcp", config: { cli: "iris" } } } }).minimaxCode?.driver).toBe("customAcp");
});

it("starts minimaxCode in ACP mode and confirms the requested permissions", async () => {
  const dir = mkdtempSync(join(tmpdir(), "iris-"));
  const dump = join(dir, "launch.json");
  const instance = await MinimaxCodeAgentDriver.create({
    instanceId: "iris", displayName: "Iris", enabled: true,
    environment: { FAKE_ACP_DUMP: dump, FAKE_ACP_MODES: "default,bypassPermissions", FAKE_ACP_MODE_ID: "permissionMode" },
    config: { cli: join(import.meta.dirname, "../../testing/fake-acp-cli.ts"), fullAuto: false },
  });
  const recorder = recordEvents(instance.adapter);
  try {
    expect(typeof instance.startAuthentication).toBe("function");
    expect(typeof instance.getAuthentication).toBe("function");
    expect(typeof instance.cancelAuthentication).toBe("function");
    const { turnId } = await instance.adapter.sendTurn({ threadId: "iris", text: "hello", approvalMode: "ask" });
    await recorder.until((event) => event.type === "turn.completed" && event.turnId === turnId);
    expect(JSON.parse(readFileSync(dump, "utf8")).argv).toEqual(["acp"]);
    expect(JSON.parse(readFileSync(dump + ".config.json", "utf8"))).toContainEqual(
      expect.objectContaining({ params: expect.objectContaining({ configId: "permissionMode", value: "default" }) }));
  } finally {
    recorder.stop();
    await instance.dispose();
    await removeTempDir(dir);
  }
});

it.skipIf(process.platform === "win32").each(["authenticated", "authorizing", "expired"])(
  "confirms MiniMax Code login from the CLI's saved state (%s)", async (status) => {
    const home = mkdtempSync(join(tmpdir(), "device-"));
    const cli = join(home, "mcode");
    const url = "https://account.minimax.io/oauth2/device/authorize?user_code=ABCD1234";
    writeFileSync(cli, `#!/bin/sh
if [ "$*" = "--version" ]; then echo 'Demo 1.0.0'; exit 0; fi
[ "$*" = "login --region global --no-browser" ] || exit 1
echo 'Open: ${url}' >&2
echo 'Code: ABCD1234' >&2
dir="$MINIMAX_DATA_DIR/auth/prod/en/mcode-public"
mkdir -p "$dir"
echo '{"status":"${status}"}' > "$dir/auth-state.json"
`, { mode: 0o700 });
    const controller = new MinimaxDeviceAuthController({
      cli, environment: () => ({ HOME: home, MINIMAX_DATA_DIR: join(home, "data"), PATH: process.env.PATH }),
      startupTimeoutMs: 3000,
    });
    try {
      const start = await controller.start();
      expect(start.authorizationUrl === url && start.userCode === "ABCD1234").toBe(true);
      await vi.waitFor(async () => {
        expect((await controller.get(start.flowId!)).phase).toBe(status === "authenticated" ? "succeeded" : status === "expired" ? "expired" : "failed");
      });
      const instance = await MinimaxCodeAgentDriver.create({
        instanceId: "studio", displayName: "Studio", enabled: true, config: { cli, fullAuto: false },
        environment: { HOME: home, MINIMAX_DATA_DIR: join(home, "data") },
      });
      try {
        expect((await instance.snapshot()).authenticated).toBe(status === "authenticated");
      } finally { await instance.dispose(); }
    } finally {
      await controller.dispose();
      await removeTempDir(home);
    }
  },
);

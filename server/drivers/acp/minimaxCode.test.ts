import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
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

it.skipIf(process.platform === "win32").each(["authenticated", "authorizing", "expired_token", "denied", "renewed", "old", "timeout", "reset"])(
  "confirms MiniMax Code login from the CLI's saved state (%s)", async (status) => {
    const home = mkdtempSync(join(tmpdir(), "device-"));
    const cli = join(home, "mcode");
    const url = "https://account.minimax.io/oauth2/device/authorize?user_code=ABCD1234";
    writeFileSync(cli, `#!/bin/sh
if [ "$*" = "--version" ]; then echo 'Demo 1.0.0'; exit 0; fi
dir="$MINIMAX_DATA_DIR/auth/prod/en/mcode-public"
mkdir -p "$dir"
if [ "$*" = "logout --region global" ]; then echo '{"status":"anonymous"}' > "$dir/auth-state.json"; exit 0; fi
[ "$*" = "login --region global --no-browser" ] || exit 1
if [ "${status}" = old ]; then echo "error: unknown option '--region'" >&2; exit 1; fi
if [ "${status}" = renewed ]; then echo '{"status":"authenticated"}' > "$dir/auth-state.json"; exit 0; fi
echo '{"status":"authorizing"}' > "$dir/auth-state.json"
echo 'Open: ${url}' >&2
echo 'Code: ABCD1234' >&2
case "${status}" in
  authenticated) echo '{"status":"authenticated"}' > "$dir/auth-state.json"; exit 0 ;;
  authorizing) exit 0 ;;
  expired_token) echo 'The OAuth server rejected the request (expired_token).' >&2 ;;
  reset) echo '{"status":"anonymous"}' > "$dir/auth-state.json"; echo 'expired_token' >&2; exit 1 ;;
  timeout) echo 'The OAuth device authorization expired.' >&2 ;;
  denied) echo 'The OAuth server rejected the request (access_denied).' >&2 ;;
esac
echo '{"status":"error"}' > "$dir/auth-state.json"
exit 1
`, { mode: 0o700 });
    const controller = new MinimaxDeviceAuthController({
      cli, environment: () => ({ HOME: home, MINIMAX_DATA_DIR: join(home, "data"), PATH: process.env.PATH }),
      startupTimeoutMs: 3000,
    });
    try {
      if (status === "old") {
        await expect(controller.start()).rejects.toThrow(/Update MiniMax Code/);
        return;
      }
      const start = await controller.start();
      if (status === "renewed") {
        expect(start.phase).toBe("succeeded");
        return;
      }
      expect(start.authorizationUrl === url && start.userCode === "ABCD1234").toBe(true);
      await vi.waitFor(async () => {
        expect((await controller.get(start.flowId!)).phase).toBe(status === "authenticated" ? "succeeded" : (status === "expired_token" || status === "timeout" || status === "reset") ? "expired" : "failed");
      });
      const instance = await MinimaxCodeAgentDriver.create({
        instanceId: "studio", displayName: "Studio", enabled: true, config: { cli, fullAuto: false },
        environment: { HOME: home, MINIMAX_DATA_DIR: join(home, "data") },
      });
      try {
        expect((await instance.snapshot()).authenticated).toBe(status === "authenticated");
        if (status === "authenticated") {
          await instance.signOut!();
          expect((await instance.snapshot()).authenticated).toBe(false);
        }
      } finally { await instance.dispose(); }
    } finally {
      await controller.dispose();
      await removeTempDir(home);
    }
  },
);

it.each(["anonymous", "error", "expired", "authorizing"])("keeps a terminal sign-in in either region when the other is %s", async (status) => {
  const home = mkdtempSync(join(tmpdir(), "regions-"));
  try {
    for (const active of ["en", "cn"]) {
      for (const region of ["en", "cn"]) {
        const dir = join(home, "auth", "prod", region, "mcode-public");
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, "auth-state.json"), JSON.stringify({ status: active === region ? "authenticated" : status }));
      }
      const instance = await MinimaxCodeAgentDriver.create({
        instanceId: "studio", displayName: "Studio", enabled: true,
        config: { cli: join(import.meta.dirname, "../../testing/fake-acp-cli.ts"), fullAuto: false },
        environment: { HOME: home, MINIMAX_DATA_DIR: home },
      });
      try { expect((await instance.snapshot()).authenticated).toBe(true); }
      finally { await instance.dispose(); }
    }
  } finally { await removeTempDir(home); }
});

it.skipIf(process.platform === "win32").each(["authenticated", "refreshing", "logout_pending"])("signs out both regional sessions and verifies the result (%s)", async (status) => {
  const home = mkdtempSync(join(tmpdir(), "regional-logout-"));
  const cli = join(home, "mcode");
  const data = join(home, "studio");
  const controller = new MinimaxDeviceAuthController({
    cli, environment: () => ({ HOME: home, MINIMAX_DATA_DIR: data, PATH: process.env.PATH }),
  });
  try {
    for (const region of ["en", "cn"]) {
      const dir = join(data, "auth", "prod", region, "mcode-public");
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "auth-state.json"), JSON.stringify({ status }));
    }
    writeFileSync(cli, `#!/bin/sh
case "$*" in
  "logout --region global") region=en ;;
  "logout --region cn") region=cn ;;
  *) exit 1 ;;
esac
echo '{"status":"anonymous"}' > "$MINIMAX_DATA_DIR/auth/prod/$region/mcode-public/auth-state.json"
`, { mode: 0o700 });
    await controller.signOut();
    for (const region of ["en", "cn"]) {
      const state = join(data, "auth", "prod", region, "mcode-public", "auth-state.json");
      expect(JSON.parse(readFileSync(state, "utf8")).status).toBe("anonymous");
    }
  } finally {
    await controller.dispose();
    await removeTempDir(home);
  }
});

it.skipIf(process.platform === "win32").each([0, 1])("reports offline sign-out even with exit code %s", async code => {
  const home = mkdtempSync(join(tmpdir(), "pending-logout-"));
  const cli = join(home, "mcode");
  const dir = join(home, "auth", "prod", "en", "mcode-public");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "auth-state.json"), JSON.stringify({ status: "authenticated" }));
  const second = join(home, "auth", "prod", "cn", "mcode-public");
  mkdirSync(second, { recursive: true });
  writeFileSync(join(second, "auth-state.json"), JSON.stringify({ status: "authenticated" }));
  writeFileSync(cli, `#!/bin/sh
if [ "$*" = "--version" ]; then echo 'Demo 1.0.0'; exit 0; fi
if [ "$*" = "logout --region cn" ]; then
  echo '{"status":"anonymous"}' > "$MINIMAX_DATA_DIR/auth/prod/cn/mcode-public/auth-state.json"
  exit 0
fi
echo '{"status":"logout_pending"}' > "$MINIMAX_DATA_DIR/auth/prod/en/mcode-public/auth-state.json"
exit ${code}
`, { mode: 0o700 });
  const instance = await MinimaxCodeAgentDriver.create({
    instanceId: "studio", displayName: "Studio", enabled: true, config: { cli, fullAuto: false },
    environment: { HOME: home, MINIMAX_DATA_DIR: home },
  });
  try {
    await expect.soft(instance.signOut!()).rejects.toThrow(/network/);
    expect(JSON.parse(readFileSync(join(second, "auth-state.json"), "utf8")).status).toBe("anonymous");
    expect(await instance.snapshot()).toMatchObject({ authenticated: false, reason: expect.stringContaining("network") });
  } finally { await instance.dispose(); await removeTempDir(home); }
});

// Command Code as a named engine (#5700, D-20261115-055): the catalogue rows it
// must have, the install path the app can run itself (it ships on npm), and the
// ACP handshake it was qualified on (command-code 1.93.5 answers behind
// `cmd acp`). The scripted fake ACP CLI stands in for the vendor binary; no
// Command Code account and no paid turn is needed here.
import { chmodSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ensureDirs, instanceConfigs } from "../../config.ts";
import type { ProviderInstance } from "../../contracts.ts";
import { recordEvents, type EventRecorder } from "../../testing/events.ts";
import { removeTempDir } from "../../testing/cleanup.ts";
import { serverInstallFor } from "../../engines/engine-install.ts";
import { HARNESS_TOOL_NAME } from "../../../shared/harness-matrix.ts";
import { BUILT_IN_DRIVERS } from "../builtIn.ts";
import { CommandCodeAgentDriver } from "./commandcode.ts";

const FAKE_CLI = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "testing", "fake-acp-cli.ts");

describe("Command Code engine (#5700)", () => {
  let scratch: string;
  let instance: ProviderInstance | undefined;
  let recorder: EventRecorder | undefined;

  beforeEach(() => {
    ensureDirs();
    chmodSync(FAKE_CLI, 0o755);
    scratch = mkdtempSync(join(tmpdir(), "sagax-commandcode-engine-"));
  });
  afterEach(async () => {
    recorder?.stop();
    await instance?.dispose();
    instance = undefined;
    recorder = undefined;
    await removeTempDir(scratch);
  });

  it("is in the catalogue under its own name, so it is a choice and not a name to type blind", () => {
    expect(BUILT_IN_DRIVERS.some((driver) => driver.driverKind === "commandCodeAgent")).toBe(true);
    expect(instanceConfigs({}).commandCode?.driver).toBe("commandCodeAgent");
    expect(HARNESS_TOOL_NAME.commandCodeAgent).toBe("Command Code");
    expect(CommandCodeAgentDriver.metadata).toMatchObject({ displayName: "Command Code", access: "custom" });
    // Its model list is the CLI's own: nothing is shipped, Refresh asks the agent.
    expect(CommandCodeAgentDriver.models.options).toEqual([]);
  });

  it("installs from npm by the app itself, the way Cline and Copilot do", () => {
    const install = CommandCodeAgentDriver.install;
    expect(install?.command?.darwin).toBe("npm install -g command-code");
    expect(install?.command?.win32).toBe("npm install -g command-code");
    expect(install?.needsNode).toBe(true);
    expect(install?.signInCommand).toBe("cmd login");
    expect(install?.docsUrl).toBe("https://commandcode.ai/docs/acp");
    // An engine outside engines.lock.json that installs from npm still gets the
    // app's own install path, so a person never has to open a terminal for it.
    expect(serverInstallFor(install, true)).toEqual({ package: "command-code" });
    expect(serverInstallFor(install, false)).toBeNull();
  });

  it("starts Command Code's ACP server with `acp`, as command-code 1.93.5 answers", async () => {
    const dump = join(scratch, "launch.json");
    instance = await CommandCodeAgentDriver.create({
      instanceId: "commandcode-engine-test", displayName: "Command Code", enabled: true,
      environment: { CMD_API_KEY: "commandcode-fixture-key", FAKE_ACP_DUMP: dump },
      config: { cli: FAKE_CLI, fullAuto: false },
    });
    recorder = recordEvents(instance.adapter);
    const { turnId } = await instance.adapter.sendTurn({ threadId: "commandcode-chat", text: "hi" });
    await recorder.until((event) => event.type === "turn.completed" && event.turnId === turnId);
    expect(recorder.events.every((event) => event.provider === "commandCodeAgent")).toBe(true);

    const launch = JSON.parse(readFileSync(dump, "utf8")) as { argv: string[]; env: Record<string, string | undefined> };
    expect(launch.argv).toEqual(["acp"]);
    expect(launch.env.CMD_API_KEY).toBe("commandcode-fixture-key");
  });

  it("is available with a working CLI, because the login stays the CLI's", async () => {
    instance = await CommandCodeAgentDriver.create({
      instanceId: "commandcode-engine-snapshot", displayName: "Command Code", enabled: true,
      environment: {}, config: { cli: FAKE_CLI, fullAuto: false },
    });
    expect(await instance.snapshot()).toMatchObject({ state: "available" });
  });
});

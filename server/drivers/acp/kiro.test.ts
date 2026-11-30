// Kiro CLI as a named engine (#5700, D-20261115-055): the catalogue rows it must
// have, the install line Settings shows for a CLI with no npm package, and the
// ACP handshake it was qualified on (kiro-cli 3.6.2 answers behind `acp`). The
// scripted fake ACP CLI stands in for the vendor binary; no Kiro account and no
// paid turn is needed here.
import { chmodSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ensureDirs, instanceConfigs } from "../../config.ts";
import type { ProviderInstance } from "../../contracts.ts";
import { recordEvents, type EventRecorder } from "../../testing/events.ts";
import { removeTempDir } from "../../testing/cleanup.ts";
import { HARNESS_TOOL_NAME } from "../../../shared/harness-matrix.ts";
import { BUILT_IN_DRIVERS } from "../builtIn.ts";
import { KiroAgentDriver } from "./kiro.ts";

const FAKE_CLI = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "testing", "fake-acp-cli.ts");

describe("Kiro CLI engine (#5700)", () => {
  let scratch: string;
  let instance: ProviderInstance | undefined;
  let recorder: EventRecorder | undefined;

  beforeEach(() => {
    ensureDirs();
    chmodSync(FAKE_CLI, 0o755);
    scratch = mkdtempSync(join(tmpdir(), "sagax-kiro-engine-"));
  });
  afterEach(async () => {
    recorder?.stop();
    await instance?.dispose();
    instance = undefined;
    recorder = undefined;
    await removeTempDir(scratch);
  });

  it("is in the catalogue under its own name, so it is a choice and not a name to type blind", () => {
    expect(BUILT_IN_DRIVERS.some((driver) => driver.driverKind === "kiroAgent")).toBe(true);
    expect(instanceConfigs({}).kiro?.driver).toBe("kiroAgent");
    expect(HARNESS_TOOL_NAME.kiroAgent).toBe("Kiro CLI");
    expect(KiroAgentDriver.metadata).toMatchObject({ displayName: "Kiro CLI", access: "custom" });
    // Its model list is Kiro's own: nothing is shipped, Refresh asks the agent.
    expect(KiroAgentDriver.models.options).toEqual([]);
  });

  it("shows the vendor installer and the terminal sign-in, the way Droid does", () => {
    const install = KiroAgentDriver.install;
    expect(install?.command?.darwin).toBe("curl -fsSL https://cli.kiro.dev/install | bash");
    expect(install?.command?.linux).toBe("curl -fsSL https://cli.kiro.dev/install | bash");
    expect(install?.signInCommand).toBe("kiro-cli login");
    expect(install?.docsUrl).toBe("https://kiro.dev/docs/getting-started/installation/");
    // Kiro publishes no npm package, so Settings cannot install it itself.
    expect(install?.command?.win32).toBeUndefined();
    expect(install?.needsNode).toBeUndefined();
  });

  it("starts Kiro's ACP server with `acp`, as kiro-cli 3.6.2 answers", async () => {
    const dump = join(scratch, "launch.json");
    instance = await KiroAgentDriver.create({
      instanceId: "kiro-engine-test", displayName: "Kiro CLI", enabled: true,
      environment: { KIRO_API_KEY: "kiro-fixture-key", FAKE_ACP_DUMP: dump },
      config: { cli: FAKE_CLI, fullAuto: false },
    });
    recorder = recordEvents(instance.adapter);
    const { turnId } = await instance.adapter.sendTurn({ threadId: "kiro-chat", text: "hi" });
    await recorder.until((event) => event.type === "turn.completed" && event.turnId === turnId);
    expect(recorder.events.every((event) => event.provider === "kiroAgent")).toBe(true);

    const launch = JSON.parse(readFileSync(dump, "utf8")) as { argv: string[]; env: Record<string, string | undefined> };
    expect(launch.argv).toEqual(["acp"]);
    expect(launch.env.KIRO_API_KEY).toBe("kiro-fixture-key");
  });

  it("is available with a working CLI, because the login stays the CLI's", async () => {
    instance = await KiroAgentDriver.create({
      instanceId: "kiro-engine-snapshot", displayName: "Kiro CLI", enabled: true,
      environment: {}, config: { cli: FAKE_CLI, fullAuto: false },
    });
    expect(await instance.snapshot()).toMatchObject({ state: "available" });
  });
});

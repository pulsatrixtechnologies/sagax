import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeTempDir } from "../../testing/cleanup.ts";
import { recordEvents } from "../../testing/events.ts";
import { MinimaxCodeAgentDriver } from "./minimaxCode.ts";
import { expect, it } from "vitest";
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

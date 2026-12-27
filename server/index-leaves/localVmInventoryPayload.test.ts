// The settings list of per-bot desktops, and a saved folder whose desktop is gone (#9879).
import { mkdirSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { perBotLocalVmTarget, type LocalVmTarget } from "../computer/container-computer.ts";
import { desktopSharedFolder, setDesktopSharedFolder } from "../computer/desktop-shared-folder.ts";
import { DATA_DIR } from "../config.ts";
import { createLocalVmInventoryPayload } from "./localVmInventoryPayload.ts";

const ada = { id: "ada", name: "Ada" };
const nimbus = { id: "nimbus", name: "Nimbus" };
const nova = { id: "nova", name: "Nova" };

const payload = (mode: "shared" | "per-bot", created: Array<{ id: string }>) => createLocalVmInventoryPayload(() => ({
  cfg: { localVm: { mode } },
  store: { bots: [ada, nimbus, nova] },
  containerRuntimeStatus: async () => ({ runtime: "docker", daemonUp: true }),
  discoverExistingPerBotLocalVms: async (bots: Array<{ id: string }>) =>
    bots.filter((bot) => created.some(({ id }) => id === bot.id)).map((bot) => ({ bot, target: perBotLocalVmTarget(bot.id) })),
  containerComputerStatus: async (_run: unknown, _platform: unknown, target: LocalVmTarget) => {
    const exists = created.some(({ id }) => perBotLocalVmTarget(id).key === target.key);
    return { container: exists ? "stopped" : "missing", managed: exists, ready: false, problem: null, shared_folder: desktopSharedFolder(target.key) };
  },
  localVmMaxInstances: () => 3,
  noteLocalVmSeen: () => {},
  localVmActiveThreads: new Set(),
  localVmLeaseFor: () => ({ current: () => null }),
}))();

beforeEach(() => {
  mkdirSync(DATA_DIR, { recursive: true });
  setDesktopSharedFolder(perBotLocalVmTarget("ada").key, "/plans");
});
afterEach(() => setDesktopSharedFolder(perBotLocalVmTarget("ada").key, null));

describe("the per-bot desktops the settings page lists", () => {
  it("keeps a row for a saved folder whose desktop does not exist, and one row for a desktop that does", async () => {
    expect((await payload("per-bot", [nimbus])).instances).toMatchObject([
      { botId: "nimbus", container: "stopped", sharedFolder: null },
      { botId: "ada", container: "missing", managed: true, sharedFolder: "/plans" },
    ]);
    expect((await payload("per-bot", [ada])).instances).toMatchObject([{ botId: "ada", container: "stopped", sharedFolder: "/plans" }]);
  });

  it("drops the row once the folder is no longer shared, or when one desktop serves every bot", async () => {
    expect((await payload("shared", [])).instances).toEqual([]);
    setDesktopSharedFolder(perBotLocalVmTarget("ada").key, null);
    expect((await payload("per-bot", [])).instances).toEqual([]);
  });
});

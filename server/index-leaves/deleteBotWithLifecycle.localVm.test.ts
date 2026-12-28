// Deleting a bot whose own Local VM exists, never existed, or cannot be checked (#9880).
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { beforeEach, expect, it, vi } from "vitest";

const { status, action, removeCloud } = vi.hoisted(() => ({ status: vi.fn(), action: vi.fn(), removeCloud: vi.fn() }));
vi.mock("../computer/container-computer.ts", async original => ({
  ...await original<typeof import("../computer/container-computer.ts")>(), containerComputerStatus: status, containerComputerAction: action,
}));
vi.mock("../computer/vps-computer.ts", () => ({ listManagedVpsComputers: async () => ({ configured: false, instances: [] }) }));
vi.mock("../computer/boat.ts", () => ({
  boatConfigured: () => false, deleteManagedBoat: removeCloud,
  listManagedBoats: async () => ({ configured: true, available: true, instances: [{ ownerBotId: "ada", boxId: "b1", name: "box" }] }),
}));

import { DATA_DIR } from "../config.ts";
import { perBotLocalVmTarget } from "../computer/container-computer.ts";
import { SHARED_FOLDERS_FILE } from "../computer/desktop-shared-folder.ts";
import { createDeleteBotWithLifecycle } from "./deleteBotWithLifecycle.ts";

const target = perBotLocalVmTarget("ada");
const engines = join(DATA_DIR, "desktop-engines.json");
const PAST_LOCAL_VM = "the Local VM is settled";

/** Deletes "ada" up to the last check before the bot itself is erased. */
async function remove(): Promise<unknown> {
  const quiet = new Map();
  const host = {
    localVmModeChangeBusy: false, cfg: { localVm: { mode: "per-bot" } },
    computerProviderConfigTransitions: new Set(), boatLifecycleBusyBots: new Set(), localVmActiveThreads: new Set(), localVmLifecycleBusy: new Set(),
    localVmSeen: new Set(), localVmIdles: quiet, localVmLeases: { forget: () => {} }, localVmLeaseFor: () => ({ current: () => null }),
    store: { bot: () => ({ id: "ada", name: "Ada", threadId: "t" }), tasks: () => [], groups: [] },
    routines: { activeRunForBot: () => null }, activeGroupTurnForBot: () => null, hasDirectDispatch: () => false,
    managedBoatOwners: () => [], browserCleanup: { prepare: () => null }, interruptAllDirectThreads: async () => {},
    stopScreenPoller: () => {}, activeVpsThreads: quiet, lastReply: quiet, computerControl: { forget: () => {} }, computerControlRevision: quiet,
  };
  const known = new Proxy(host as Record<string, unknown>, { get: (all, key: string) => key in all ? all[key] : () => () => {} });
  let checks = 0;
  return createDeleteBotWithLifecycle(() => known)("ada", () => { if (++checks === 3) throw new Error(PAST_LOCAL_VM); });
}
const vm = (over: object) => ({ container_name: target.containerName, daemonUp: true, managed: false, ...over });
const mayEdit = () => writeFileSync(join(DATA_DIR, SHARED_FOLDERS_FILE), JSON.stringify({ [target.key]: [{ folder: join(DATA_DIR, "plans"), access: "withdrawn" }] }));

beforeEach(() => {
  status.mockReset();
  action.mockReset();
  removeCloud.mockReset().mockResolvedValue({ pending: false });
  mkdirSync(DATA_DIR, { recursive: true });
  for (const path of [engines, join(DATA_DIR, SHARED_FOLDERS_FILE), target.workspaceDir]) rmSync(path, { recursive: true, force: true });
});

it("deletes a bot that never had a desktop when no engine is installed or running", async () => {
  status.mockResolvedValue(vm({ container: "unknown", daemonUp: false }));
  await expect(remove()).rejects.toThrow(PAST_LOCAL_VM);
  expect(action).not.toHaveBeenCalled();
});

it("keeps the bot while its desktop may still be there", async () => {
  status.mockResolvedValue(vm({ container: "unknown" }));
  expect(await remove()).toMatchObject({ status: 409, body: { error: expect.stringContaining("Could not confirm") } });
  mkdirSync(join(target.workspaceDir), { recursive: true });
  status.mockResolvedValue(vm({ container: "unknown", daemonUp: false }));
  expect(await remove()).toMatchObject({ status: 409 });
  mkdirSync(dirname(engines), { recursive: true });
  // it could write in a folder: every engine has to confirm the removal
  mayEdit();
  status.mockResolvedValue(vm({ container: "running", managed: true }));
  action.mockResolvedValue({ container: "unknown" });
  await expect(remove()).rejects.toMatchObject({ status: 409 });
  expect(status).toHaveBeenLastCalledWith(undefined, undefined, target, { verifyAbsence: true });
});

it("forgets the engines of the deleted bot's desktop", async () => {
  writeFileSync(engines, JSON.stringify({ [target.key]: ["docker"], shared: ["docker"] }));
  status.mockResolvedValue(vm({ container: "stopped", managed: true }));
  action.mockResolvedValue({ container: "missing" });
  await expect(remove()).rejects.toThrow(PAST_LOCAL_VM);
  expect(action).toHaveBeenCalledWith("remove", undefined, undefined, target);
  expect(JSON.parse(readFileSync(engines, "utf8"))).toEqual({ shared: ["docker"] });
});

it("removes nothing while an engine still has to confirm, and names it", async () => {
  mayEdit();
  status.mockResolvedValue(vm({ container: "running", managed: true, unanswered: ["podman"] }));
  action.mockResolvedValue({ container: "unknown" });
  expect(await remove()).toEqual({ status: 409, body: {
    error: expect.stringContaining("Start Podman"), code: "local_vm_unconfirmed", engines: ["podman"],
  } });
  expect(action).not.toHaveBeenCalled();
  expect(removeCloud).not.toHaveBeenCalled();
});

it("removes the desktop from each engine that still holds it", async () => {
  mayEdit();
  status.mockResolvedValue(vm({ container: "running", managed: true, unanswered: [] }));
  action.mockResolvedValueOnce({ container: "stopped", managed: true }).mockResolvedValue({ container: "missing" });
  await expect(remove()).rejects.toThrow(PAST_LOCAL_VM);
  expect(action).toHaveBeenCalledTimes(2);
  expect(removeCloud).toHaveBeenCalledTimes(1);
});

it("names the stopped engine of a desktop that has files", async () => {
  mkdirSync(target.workspaceDir, { recursive: true });
  status.mockResolvedValue(vm({ container: "unknown", daemonUp: false, available: ["docker"] }));
  expect(await remove()).toMatchObject({ status: 409, body: { code: "local_vm_unconfirmed", engines: ["docker"] } });
});

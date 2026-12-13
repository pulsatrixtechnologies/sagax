import { expect, it } from "vitest";
import { createSelectableComputers } from "./selectableComputers.ts";

it("distinguishes a missing desktop handoff from a driver failure", async () => {
  const host = {
    registry: { get: () => ({ adapter: { capabilities: { localComputerMcp: true } } }) },
    IDENTITY: { kind: "desktop" }, managedPolicy: { computerRefusal: () => null },
    computerToolsRefusal: () => null, surfaceLabel: String, shouldMountLocalComputer: () => true,
    boat: { boatConfigured: () => false }, cloudEngine: () => ({}), cloudPlaceRefusal: () => ({ message: "offline" }),
    readCuaConnection: () => null, launchedByDesktopApp: () => false, readCuaUnavailableReason: () => "driver warming up",
  };
  const list = createSelectableComputers(() => host);
  const local = async () => (await list({ name: "Finch", modelSelection: { instanceId: "maple" } }))[2];
  expect(await local()).toMatchObject({ available: false, reason: expect.stringContaining("desktop app did not start this server") });
  host.launchedByDesktopApp = () => true;
  expect((await local()).reason).toContain("driver warming up");
  host.readCuaUnavailableReason = () => "";
  expect((await local()).reason).toContain("has not provided");
});

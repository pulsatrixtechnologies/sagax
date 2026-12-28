import { expect, it } from "vitest";
import type { ContainerComputerStatus } from "../computer/local-vm-target.ts";
import { localVmImageIsOlder, localVmTerminalPlace } from "./localVmPresence.ts";

const status = (container: ContainerComputerStatus["container"], imageMatches = false) =>
  ({ runtime: "docker", container, imageMatches }) as ContainerComputerStatus;

it("offers a terminal only in a desktop an engine showed", () => {
  expect(localVmTerminalPlace(status("running"), "vm")).toEqual({ hostLabel: "vm", status: "online" });
  expect(localVmTerminalPlace(status("stopped"), "vm")).toMatchObject({ hostLabel: "vm", status: "offline" });
  expect(localVmTerminalPlace(status("missing"), "vm")).toBeNull();
  expect(localVmTerminalPlace(status("unknown"), "vm")).toBeNull();
});

it("creates only an existing desktop again for a newer image", () => {
  expect((["running", "stopped", "missing", "unknown"] as const).filter(container => localVmImageIsOlder(status(container)))).toEqual(["running", "stopped"]);
  expect(localVmImageIsOlder(status("running", true))).toBe(false);
});

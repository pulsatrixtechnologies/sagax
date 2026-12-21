import { describe, expect, it } from "vitest";
import { deviceMachineId, hostMachineId, reachableMachines, type ReachableMachine } from "./reachable-machines.ts";

const INPUT = {
  places: [
    { kind: "cloud" as const, name: "Cloud", online: true },
    { kind: "vm" as const, name: "Local VM", online: false },
    { kind: "local" as const, name: "This computer", online: true },
    { kind: "browser" as const, name: "Browser", online: true },
  ],
  hosts: [
    { name: "Build Box", online: true, access: "always", shellOnly: false },
    { name: "Lab PC", online: false, access: "never", shellOnly: true },
  ],
  devices: [
    { key: "ada-mac", name: "Ada's Mac", platform: "darwin", online: true, access: "always" as const },
    { key: "office-pc", name: "Office PC", platform: "win32", online: false, access: "never" as const },
  ],
};

describe("reachableMachines: the one list of every reachable machine", () => {
  it("orders places, then hosts, then the person's computers, with stable ids", () => {
    const ids = reachableMachines(INPUT).map((entry) => entry.id);
    expect(ids).toEqual(["cloud", "vm", "local", "browser", hostMachineId("Build Box"), hostMachineId("Lab PC"), "ada-mac", "office-pc"]);
  });

  it("keeps device grants and merges only the live scopes of each loan", () => {
    const machines = reachableMachines({
      devices: [
        { key: "desk", name: "Desk", online: true, access: "ask", can: ["apps"] },
        { key: "lab", name: "Lab", online: false, access: "never" },
      ],
      loans: [
        { name: "DESK", folders: [{}] },
        { name: "desk", online: false, scopes: { terminal: true } },
        { name: "Lab", computer: true },
        { name: "Spare", scopes: {}, online: false },
        { name: "Remote", terminal: true, computer: true },
      ],
    });
    expect(machines).toMatchObject([
      { id: "desk", online: true, access: "ask", can: ["apps", "files"] },
      { id: "lab", online: true, access: "never", can: [] },
      { id: "spare", online: false, access: null, can: [] },
      { id: "remote", online: true, can: ["shell", "screen"] },
    ]);
  });

  it("every entry has kind, name, online, access and what it can do", () => {
    for (const entry of reachableMachines(INPUT) as ReachableMachine[]) {
      expect(Object.keys(entry).sort()).toEqual(["access", "can", "id", "kind", "name", "online"]);
      expect(typeof entry.name).toBe("string");
      expect(typeof entry.online).toBe("boolean");
      expect(Array.isArray(entry.can)).toBe(true);
    }
  });

  it("a shared computer and a device row of the same computer get the same id", () => {
    // list_shared_computers rows carry no key; the bridge keys a device by
    // its name in lower case, so both land on the one id.
    expect(deviceMachineId("Ada's Mac")).toBe("ada's mac");
    const shared = reachableMachines({ devices: [{ name: "Ada's Mac", online: true }] });
    const listed = reachableMachines({ devices: [{ key: deviceMachineId("Ada's Mac"), name: "Ada's Mac", platform: "darwin", online: true, access: "always" }] });
    expect(shared.map((entry) => entry.id)).toEqual(listed.map((entry) => entry.id));
    expect(shared[0]!.id).toBe("ada's mac");
  });

  it("never access leaves nothing to do; a shell-only host only a shell", () => {
    const machines = reachableMachines(INPUT);
    expect(machines.find((entry) => entry.id === "office-pc")?.can).toEqual([]);
    expect(machines.find((entry) => entry.id === hostMachineId("Lab PC"))?.can).toEqual([]);
    expect(machines.find((entry) => entry.id === hostMachineId("Build Box"))?.can).toEqual(["shell", "screenshot", "vm"]);
    expect(machines.find((entry) => entry.id === "cloud")?.can).toContain("shell");
  });

  it("an empty turn still lists the four places", () => {
    expect(reachableMachines({ places: INPUT.places }).map((entry) => entry.id)).toEqual(["cloud", "vm", "local", "browser"]);
    expect(reachableMachines({})).toEqual([]);
  });
});

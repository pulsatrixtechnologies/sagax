// One list of every machine the bots can reach (D-20261129-008, #8612):
// the places of a turn (cloud, vm, local, browser), the enrolled hosts of
// this bot, and the person's own computers.
// Both internal listings use this projection. A live loan can supply
// access to files even while the desktop bridge is disconnected.
// Inputs are scoped to the current person by the caller.

export type ReachableMachineKind = "cloud" | "vm" | "local" | "browser" | "host" | "device";

export interface ReachableMachine {
  /** The one id: a place's kind, "host:<name in lower case>", or the
   * device key (the computer name in lower case). */
  id: string;
  kind: ReachableMachineKind;
  /** The name the person reads and the one their words use. */
  name: string;
  online: boolean;
  /** What the person allows on a host or one of their computers
   * ("always" | "ask" | "never"); null on a place, which has no such rule. */
  access: "always" | "ask" | "never" | null;
  /** What can be done here, in order; empty when nothing may. */
  can: string[];
}

/** A place of a turn: one of the four kinds, usable now or not. */
export interface PlaceMachine {
  kind: "cloud" | "vm" | "local" | "browser";
  name: string;
  online: boolean;
  can?: string[];
}

/** An enrolled host of this bot, as the host store reports it. */
export interface HostMachine {
  name: string;
  online: boolean;
  access?: string | null;
  shellOnly?: boolean;
}

/** One of the person's computers as a list carries it: a device row
 * (TurnComputer) or a shared-computers row, which has no key of its own. */
export interface DeviceMachine {
  /** The device key (the computer name in lower case); absent: derived
   * from the name, the way the desktop bridge keys its rows. */
  key?: string;
  /** The system of the row, when it carries one; the list does not use it. */
  platform?: string;
  name: string;
  online: boolean;
  access?: "always" | "ask" | "never" | null;
  /** What this computer can do here; absent: what its access allows. */
  can?: string[];
}

/** What a place can do when the caller does not say: the words each
 * surface's tools already use for it. */
const PLACE_CAN: Record<PlaceMachine["kind"], string[]> = {
  cloud: ["shell", "files", "long_jobs"],
  vm: ["shell", "desktop"],
  local: ["shell", "files", "apps", "screen"],
  browser: ["web"],
};

/** What one of the person's computers can do under an access rule. */
const DEVICE_CAN = ["shell", "files", "apps", "screen"];

/** The id of a host entry: its name in lower case, the way a name is matched. */
export function hostMachineId(name: string): string {
  return `host:${name.trim().toLowerCase()}`;
}

/** The device key of a computer, the way the desktop bridge keys its rows:
 * the computer name in lower case, stable across reconnects. A shared
 * computer of list_shared_computers and a device of My devices get the
 * same id from the same name. */
export function deviceMachineId(name: string, key?: string): string {
  return (key?.trim() || name.trim()).toLowerCase();
}

function normalizeAccess(value: string | null | undefined): "always" | "ask" | "never" | null {
  return value === "always" || value === "ask" || value === "never" ? value : null;
}

/** The one list, in the one order: the places (cloud, vm, local, browser),
 * then the hosts in the order they were given, then the person's computers
 * in device-row order. Sources keep their own order; nothing is sorted
 * here, so two surfaces built from the same sources agree by construction. */
export function reachableMachines(input: {
  places?: readonly PlaceMachine[];
  hosts?: readonly HostMachine[];
  devices?: readonly DeviceMachine[];
  loans?: readonly unknown[];
}): ReachableMachine[] {
  const machines: ReachableMachine[] = [];
  for (const place of input.places ?? []) {
    machines.push({ id: place.kind, kind: place.kind, name: place.name, online: place.online, access: null, can: place.can ?? PLACE_CAN[place.kind] });
  }
  for (const host of input.hosts ?? []) {
    const access = normalizeAccess(host.access);
    machines.push({
      id: hostMachineId(host.name),
      kind: "host",
      name: host.name,
      online: host.online,
      access,
      can: access === "never" ? [] : host.shellOnly ? ["shell"] : ["shell", "screenshot", "vm"],
    });
  }
  const devices = new Map<string, ReachableMachine>();
  for (const device of input.devices ?? []) {
    const id = deviceMachineId(device.name, device.key);
    devices.set(id, {
      id, kind: "device", name: device.name, online: device.online,
      access: device.access ?? null,
      can: device.access === "never" ? [] : device.can ?? DEVICE_CAN,
    });
  }
  for (const row of input.loans ?? []) {
    const loan = loanMachine(row);
    if (!loan) continue;
    const device = devices.get(loan.id);
    if (!device) devices.set(loan.id, loan);
    else {
      device.access ??= loan.access;
      // Only live sources contribute when at least one is connected.
      if (device.access === "never") device.can = [];
      else if (!device.online && loan.online) device.can = loan.can;
      else if (device.online === loan.online) device.can = [...new Set([...device.can, ...loan.can])];
      device.online ||= loan.online;
    }
  }
  return [...machines, ...devices.values()];
}

type LoanScopes = { folders?: unknown[]; terminal?: boolean; screen?: boolean; computer?: boolean };

/** Live registrations carry their grants directly. Status rows nest them under scopes. */
function loanMachine(row: unknown): ReachableMachine | undefined {
  const entry = row as LoanScopes & { name?: string; key?: string; online?: boolean; access?: string; scopes?: LoanScopes };
  if (typeof entry?.name !== "string" || !entry.name.trim()) return;
  const scopes = entry.scopes ?? entry;
  const access = normalizeAccess(entry.access);
  const can = access === "never" ? [] : [
    ...(scopes.terminal === true ? ["shell"] : []),
    ...(Array.isArray(scopes.folders) && scopes.folders.length ? ["files"] : []),
    ...(scopes.screen === true || scopes.computer === true ? ["screen"] : []),
  ];
  return {
    id: deviceMachineId(entry.name, typeof entry.key === "string" ? entry.key : undefined),
    kind: "device", name: entry.name, access, can,
    online: entry.online === true || (entry.online === undefined && !entry.scopes),
  };
}

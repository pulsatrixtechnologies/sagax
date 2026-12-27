// The rows of the person's one device list (Settings > Computer > Devices,
// #6086), built in one place for that page and for any other view of the same
// devices: the installs the server lists, this computer first; this computer
// itself where the server lists none; a phone paired to this computer; and a
// browser or an app that holds a session on this server. A device known to two
// of those sources is one row, never two, and no source gets a list of its own.
// Pure rules, no React: useMyDeviceRows.ts reads the sources and binds the
// actions.
import type { CompanionState, PhoneDevice } from "@/components/PhoneSetupFlow";
import type { MyDevice } from "@/lib/desktop-bridge";
import { t } from "@/lib/i18n";
import type { LocaleKey } from "@/locales";
import { groupDevices, machineName, pairedOnRows, pairedOnlyDevices, phoneIdentity, type DeviceListRow } from "./MyDevicesList";

/** A phone paired to this computer, with whether it is connected right now. */
export type ConnectedPhone = PhoneDevice & { online: boolean };

/** The phones paired to this computer, as the one device list needs them: the
 * host says which ones are connected now, the rest read by their last sight. */
export function companionPhones(state: Pick<CompanionState, "devices" | "connectedDeviceIds"> | null): ConnectedPhone[] {
  if (!state) return [];
  const connected = new Set(state.connectedDeviceIds ?? []);
  return state.devices.map((device) => ({ ...device, online: connected.has(device.id) }));
}

/** A session on this server, as GET /api/me/sessions lists it. */
export interface ServerSession {
  id: string;
  label: string;
  scopes: string[];
  lastSeenAt: number;
  expiresAt: number;
  /** An application the person authorized (#9826): the team and the actions it was given. */
  application?: { space: { name: string }; actions: string[] };
  /** Opened by a one-time link: this remote session and nothing else (#9646). */
  remoteSession?: { id: string };
}

/** The key of the row a session gets when no listed device answers for it. */
export const sessionRowKey = (id: string): string => `session:${id}`;

/** The key of the row this computer gets where the server lists no device. */
export const THIS_COMPUTER_ROW = "this-computer";

/** A device's name as a session's label would give it: case, spaces and the
 * suffix a computer gets from the network set aside. */
const sessionIdentity = (name: string): string => machineName(phoneIdentity(name));

const APPLICATION_ACTION: Record<string, LocaleKey> = {
  "agents.read": "myDevices.application.read",
  "agents.send": "myDevices.application.send",
};

/** What a session may do here, under its name: an application's team and
 * actions, the one remote session of a link, else the scope of a signed-in device. */
function sessionGrant({ application, remoteSession, scopes }: ServerSession): string {
  if (remoteSession) return t("remoteSession.terminal");
  if (!application) return t(scopes.includes("admin") ? "remote.serverPairing.scope.admin" : "remote.serverPairing.scope.client");
  const actions = application.actions.flatMap((action) => APPLICATION_ACTION[action] ? [t(APPLICATION_ACTION[action])] : []);
  return [t("myDevices.application.team", { team: application.space.name }), ...actions].join(" · ");
}

/** The row of each session: this window's own session is this device's row
 * when the list has one; a session labelled as a listed device is that
 * device's; any other gets a row of the same list. One session per row. An
 * application or a remote session link is never a device, whatever its name. */
function rowOfSession(devices: readonly DeviceListRow[], sessions: readonly ServerSession[], current: string | null): Map<string, string> {
  const rows = new Map<string, string>();
  const taken = new Set<string>();
  const thisDevice = devices.find((device) => device.current);
  if (thisDevice && sessions.some((session) => session.id === current)) {
    rows.set(current!, thisDevice.key);
    taken.add(thisDevice.key);
  }
  for (const session of sessions) {
    if (rows.has(session.id)) continue;
    const match = session.application || session.remoteSession ? undefined : devices.find((device) => !taken.has(device.key) && sessionIdentity(device.name) === sessionIdentity(session.label));
    if (match) taken.add(match.key);
    rows.set(session.id, match?.key ?? sessionRowKey(session.id));
  }
  return rows;
}

export interface DeviceRowsInput {
  /** The person's devices as the server lists them (empty without a bridge). */
  listed: readonly MyDevice[];
  /** The phones paired to this computer (empty where this window is not the desktop app on its own computer). */
  phones: readonly ConnectedPhone[];
  /** The person's own sessions on this server. */
  sessions?: readonly ServerSession[];
  /** The id of this window's session, null on the server's own computer. */
  current?: string | null;
  /** The name of this computer when this window is the desktop app on it: its
   * row when the server lists no device at all. */
  thisComputer?: string | null;
  now?: number;
}

export interface DeviceRowsModel {
  devices: DeviceListRow[];
  /** Row key to the id of the phone paired to this computer it stands for. */
  pairedOn: Record<string, string>;
  /** Row key to the id of the session that device holds (never this window's own). */
  signedInOn: Record<string, string>;
}

/** The rows of the one list, in order: the server's devices (this one first),
 * else this computer; then a paired phone the server does not know; then a
 * session no row answers for. */
export function deviceRowsModel({ listed, phones, sessions = [], current = null, thisComputer = null, now = Date.now() }: DeviceRowsInput): DeviceRowsModel {
  const own: MyDevice[] = listed.length === 0 && thisComputer
    ? [{ key: THIS_COMPUTER_ROW, name: thisComputer, kind: "computer", platform: "", online: true, lastSeenAt: now, access: null, current: true, desktopId: null }]
    : [...listed];
  // A rank exists only after a saved order. Phones have none, so they stay after the computers.
  const ranked = own.some((device) => typeof device.rank === "number");
  const ordered = ranked
    ? [...own].sort((a, b) => (a.rank ?? Number.MAX_SAFE_INTEGER) - (b.rank ?? Number.MAX_SAFE_INTEGER))
    : own;
  const devices: DeviceListRow[] = [...ordered, ...pairedOnlyDevices(ordered, phones)];
  const visibleDevices = groupDevices(devices).map((group) => group.device);
  const sessionRows = rowOfSession(visibleDevices, sessions, current);
  const scopesByRow = new Map<string, string>();
  const signedInOn: Record<string, string> = {};
  for (const session of sessions) {
    const key = sessionRows.get(session.id)!;
    const here = session.id === current;
    const scope = sessionGrant(session);
    if (key === sessionRowKey(session.id)) {
      devices.push({
        key,
        name: session.label,
        // what this device may do here, under its name
        subtitle: scope,
        kind: session.application ? "application" : "session",
        platform: "",
        online: here,
        lastSeenAt: session.lastSeenAt,
        access: null,
        current: here,
        desktopId: null,
      });
    } else {
      scopesByRow.set(key, scope);
    }
    // a window does not end its own session from its own row
    if (!here) signedInOn[key] = session.id;
  }
  return {
    devices: devices.map((device) => {
      const scope = scopesByRow.get(device.key);
      return scope ? { ...device, subtitle: device.subtitle ? `${device.subtitle} · ${scope}` : scope } : device;
    }),
    pairedOn: pairedOnRows(own, phones),
    signedInOn,
  };
}

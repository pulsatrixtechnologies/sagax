// The named computer of a turn: the desktop id comes from that computer
// (deviceIdFor). Another person's computer, and another of this person's
// computers, is never the target.
import { macAppOfTool } from "../../electron/mac-apps.mjs";
import { pinnedDesktopId } from "../computer/device-choice.ts";
import { DESKTOP_DEVICE_OFFLINE, type DesktopBridgeOperation, type DesktopBridges, type DeviceAskContext } from "./desktop-bridge.ts";

/** The desktop id of a computer the person named, or the offline token when
 * that computer is unknown or asleep, so the call cannot fall through to
 * another of theirs. No name: undefined, and the usual desktop is used. */
export function namedMacDesktopId(bridges: Pick<DesktopBridges, "deviceIdFor">, person: string, computer?: string | null): string | undefined {
  if (!computer?.trim()) return undefined;
  return bridges.deviceIdFor(person, computer) ?? DESKTOP_DEVICE_OFFLINE;
}

/** The desktop id an allowed Apple-app write must use. No named computer
 * on the card: undefined, the same relay as before. */
export function approvedMacAppDesktopId(bridges: Pick<DesktopBridges, "deviceIdFor">, macApp: { person?: string; computer?: string }): string | undefined {
  if (!macApp.person || !macApp.computer?.trim()) return undefined;
  return namedMacDesktopId(bridges, macApp.person, macApp.computer);
}

/** True when the named computer is connected and this tool's app is not On
 * there. Asleep or unknown stays false: the call answers "not connected"
 * instead. A true answer must not be sent anywhere, including another Mac. */
export function namedMacAppOff(bridges: Pick<DesktopBridges, "deviceIdFor" | "macAppsOf">, person: string, computer: string, tool: string): boolean {
  const desktopId = namedMacDesktopId(bridges, person, computer);
  if (!desktopId || desktopId === DESKTOP_DEVICE_OFFLINE) return false;
  const app = macAppOfTool(tool);
  if (!app) return false;
  return !bridges.macAppsOf(person, computer).apps.some((id) => id === app);
}

/** The one sentence when the named computer's app is Off. */
export function namedMacOffText(tool: string): string {
  const app = macAppOfTool(tool) ?? "that app";
  const label = `${app.slice(0, 1).toUpperCase()}${app.slice(1)}`;
  return `${label} is off on that computer. Nothing was done.`;
}

/** The one sentence when the computer belongs to someone else. */
export const OTHER_PERSONS_COMPUTER = "That computer belongs to someone else. Nothing was done.";

/** True when this turn already names its person and `person` is someone else.
 * No turn person: not a mismatch (a call with no turn keeps today's desktop). */
export function otherPersonsComputer(turnPerson: string | null | undefined, person: string | null | undefined): boolean {
  const turn = turnPerson?.trim().toLowerCase();
  const who = person?.trim().toLowerCase();
  return Boolean(turn && who && turn !== who);
}

export type TurnDesktopPin = { device?: string; principal?: string | null };

/** The desktop call of a turn. Index wires this as desktopBridgesRequest.
 * A desktop id the call already resolved (a shell or file tool that named a
 * computer) wins. Otherwise the turn's device does, offline included, so the
 * call never falls through to another computer. A person who is not the
 * turn's person is refused before any desktop is chosen. */
export function requestOnTurnDesktop(
  bridges: Pick<DesktopBridges, "deviceIdFor" | "request">,
  turnOf: (threadId: string) => TurnDesktopPin | undefined,
  person: string,
  operation: DesktopBridgeOperation,
  active: () => boolean,
  onProgress?: Parameters<DesktopBridges["request"]>[3],
  context?: DeviceAskContext & { desktopId?: string },
): Promise<unknown> {
  const turn = context?.threadId ? turnOf(context.threadId) : undefined;
  if (otherPersonsComputer(turn?.principal, person)) {
    return Promise.reject(Object.assign(new Error(OTHER_PERSONS_COMPUTER), { status: 403, code: "not_yours" }));
  }
  const pinned = context?.desktopId === undefined && context?.threadId ? turn?.device : undefined;
  return bridges.request(
    person,
    operation,
    active,
    onProgress,
    context?.desktopId ?? pinnedDesktopId(bridges.deviceIdFor(person, pinned), pinned, DESKTOP_DEVICE_OFFLINE),
    context,
  );
}

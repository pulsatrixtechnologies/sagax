// mac_app, the screen and the Apple apps of one named computer. The desktop
// id comes from that computer (deviceIdFor). Another of the person's
// computers, including the one that connected last, is never the target.
import { macAppOfTool } from "../../electron/mac-apps.mjs";
import { desktopToolOperation } from "./desktop-bridge-tools.ts";
import { DESKTOP_DEVICE_OFFLINE, type DesktopBridgeOperation, type DesktopBridges, type DeviceAskContext } from "./desktop-bridge.ts";

export type NamedMacKind = "mac_app" | "screen" | "macApps";

type NamedBridges = Pick<DesktopBridges, "deviceIdFor" | "macAppsOf" | "request">;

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

const offMessage = (tool: string): string => {
  const app = macAppOfTool(tool) ?? "that app";
  const label = `${app.slice(0, 1).toUpperCase()}${app.slice(1)}`;
  return `${label} is off on that computer. Nothing was done.`;
};

const operationFor = (kind: NamedMacKind, tool: string, args: Record<string, unknown>): DesktopBridgeOperation => {
  if (kind === "screen") {
    if (tool === "computer_list_tools" || tool === "computer_tools") return desktopToolOperation("computer_list_tools", {});
    return desktopToolOperation("computer_use", { tool_name: tool, arguments: args });
  }
  return desktopToolOperation(tool, args);
};

/** One mac_app, screen or Apple-app call on the named computer's desktop. */
export function callNamedMac(bridges: NamedBridges, input: {
  person: string;
  computer?: string | null;
  kind: NamedMacKind;
  tool: string;
  args?: Record<string, unknown>;
  active?: () => boolean;
  context?: DeviceAskContext;
}): Promise<unknown> {
  const args = input.args ?? {};
  const computer = input.computer?.trim() ? input.computer : undefined;
  const desktopId = namedMacDesktopId(bridges, input.person, computer);
  if (computer && (input.kind === "mac_app" || input.kind === "macApps") && namedMacAppOff(bridges, input.person, computer, input.tool)) {
    return Promise.reject(Object.assign(new Error(offMessage(input.tool)), { status: 409, code: "app_off" }));
  }
  return bridges.request(
    input.person,
    operationFor(input.kind, input.tool, args),
    input.active ?? (() => true),
    undefined,
    desktopId,
    input.context,
  );
}

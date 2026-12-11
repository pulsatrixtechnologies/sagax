// The Remote access switches of Settings > Permissions > My devices (#6385), read
// and changed for a bot by the person's open app
// (src/lib/device-settings.ts) over the desktop app's companion IPC, the way
// the screen does. The registry names them here, next to the IPC they use
// (shared/settings-actions.ts calls addRemoteAccessSettings).
import { DEVICE_ONLY_SETTINGS } from "./device-settings.ts";
import type { DeviceAnswer } from "./device-settings.ts";
import type { SettingSpec, SettingValue } from "./settings-spec.ts";

/** The companion IPC the screen (RemoteAccessGroup) uses for these switches,
 * narrowed to what a bot may ask for. */
export type CompanionRemote = {
  state: () => Promise<{ enabled?: boolean; keepAwake?: boolean; routes?: { wifi?: boolean; tailscale?: boolean } }>;
  keepAwake: (enabled: boolean) => Promise<unknown>;
  setRoute: (route: "wifi" | "tailscale", on: boolean) => Promise<unknown>;
  refreshTailscale: () => Promise<unknown>;
};

/** `ogb.companion` narrowed to CompanionRemote, or null in an app that has
 * no companion (a browser tab, an older build). */
export const companionRemote = (ogb: unknown): CompanionRemote | null =>
  (ogb as { companion?: CompanionRemote } | undefined)?.companion ?? null;

const bothRoutes = (state: { routes?: { wifi?: boolean; tailscale?: boolean } }): { wifi: boolean; tailscale: boolean } =>
  ({ wifi: state.routes?.wifi === true, tailscale: state.routes?.tailscale === true });

/** The answer to a Remote access switch: unsupported with no companion; a
 * refusal when the value is of the wrong kind; else the switch's value the
 * screen would show after the same IPC call the click makes. Turning the
 * private network on goes through refreshTailscale, the way the switch does:
 * that is what learns the name a phone dials by that way in. */
export async function answerRemoteSwitch(key: string, op: "get" | "set", value: string | undefined, ogb: unknown): Promise<DeviceAnswer> {
  const device = "desktop";
  const companion = companionRemote(ogb);
  if (!companion) return { device: "web", unsupported: true };
  if (key === "device.remoteKeepAwake") {
    if (op === "set") {
      if (value !== "true" && value !== "false") return { device, error: "value is true or false." };
      await companion.keepAwake(value === "true");
    }
    return { device, value: String((await companion.state()).keepAwake) };
  }
  if (op === "set") {
    let change: { route?: unknown; on?: unknown; wifi?: unknown; tailscale?: unknown };
    try {
      change = JSON.parse(value ?? "") as typeof change;
    } catch {
      return { device, error: "value is {route: wifi|tailscale, on} or {wifi, tailscale}." };
    }
    if (change.route !== undefined) {
      if (change.route !== "wifi" && change.route !== "tailscale") return { device, error: "route is wifi or tailscale." };
      if (typeof change.on !== "boolean") return { device, error: "on is true or false." };
      await (change.route === "tailscale" && change.on ? companion.refreshTailscale() : companion.setRoute(change.route, change.on));
    } else {
      if (typeof change.wifi === "boolean") await companion.setRoute("wifi", change.wifi);
      if (typeof change.tailscale === "boolean") await (change.tailscale ? companion.refreshTailscale() : companion.setRoute("tailscale", false));
    }
  }
  return { device, value: JSON.stringify(bothRoutes(await companion.state())) };
}

/** The registry's rows for the Remote access switches (#6385): the same
 * device channel as every other device setting, the value a text. The
 * registry passes its `add`; the `where` strings name where the screen has
 * the switches. */
export function addRemoteAccessSettings(add: (spec: SettingSpec) => void): void {
  const asText = (v: unknown): string => typeof v === "string" ? v : JSON.stringify(v);
  const rows: Array<[key: keyof typeof DEVICE_ONLY_SETTINGS, value: SettingValue, label: string, where: string]> = [
    ["device.remoteKeepAwake", "boolean", "Keep this computer awake while Remote access is on (desktop app)", "Settings > Permissions > Devices > Remote access > Keep this computer awake"],
    ["device.remoteRoute", "object", "One direct way in for phones: {route: wifi|tailscale, on}. get returns both switches ({wifi, tailscale})", "Settings > Permissions > Devices > Remote access > Same Wi-Fi / Private network"],
    ["device.remoteRoutes", "object", "Both direct ways in for phones at once ({wifi, tailscale}; read only: device.remoteRoute changes them)", "Settings > Permissions > Devices > Remote access"],
  ];
  for (const [key, value, label, where] of rows) add({
    key, family: "device", target: "none", label, where, value,
    read: () => ({ path: "/api/me/device-settings/apply", device: key }),
    write: (_ids, v) => ({ device: key, value: asText(v) }),
  });
}
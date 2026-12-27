import type { RemoteSessionView } from "../../shared/remote-session";

/** The app streams all three desktops. Only Windows has a script helper.
 * Older attended app cards identify themselves through screenAsks alone. */
export function controlSupportedOs(view: RemoteSessionView): boolean {
  return view.os === "windows" || view.client === "app" || (view.client === undefined && view.screenAsks === true);
}

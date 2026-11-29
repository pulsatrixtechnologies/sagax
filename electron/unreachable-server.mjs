// What this app says when a saved server never answers (main.mjs, the
// did-fail-load notice). On a Mac the operating system keeps an app off the
// local network until the person allows it there, and a server standing on
// that network then looks simply gone: nothing in the app explains where to
// turn it on, so the one place we report an unreachable server does
// (upstream #4920).
import { DISPLAY_NAME } from "./app-name.mjs";
import { isLanAddress } from "./desktop-tunnel.mjs";

/** The host of a saved origin, "" when the address is unreadable. */
function hostOf(origin) {
  try {
    return new URL(String(origin ?? "")).hostname;
  } catch {
    return "";
  }
}

/** The addresses macOS guards with its Local Network permission: a private
 * address on this network, or a `.local` name answered by Bonjour. A public
 * host needs no such permission, and neither does this computer itself. */
export function localNetworkHost(origin) {
  const host = hostOf(origin);
  if (!host) return false;
  return isLanAddress(host) || host.endsWith(".local");
}

/** The detail line under "<name> is not reachable": what happened, what the
 * app did instead, and on a Mac the one setting that can hold a local server
 * off this app. */
export function unreachableServerDetail({ errorDescription, origin, platform = process.platform }) {
  const base = `${errorDescription}. Showing the local server instead; choose it again from the Server menu when it is back.`;
  if (platform !== "darwin" || !localNetworkHost(origin)) return base;
  return `${base} If ${hostOf(origin)} is on this network: macOS keeps apps off the local network until you allow them, so turn on ${DISPLAY_NAME} in System Settings → Privacy & Security → Local Network and try again.`;
}

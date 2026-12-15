// The microphone Chromium hides from a plain http page, and the saved servers it
// should not hide it from.
//
// Chromium calls every origin whose address is not https "insecure", even a
// server the person runs on their own network, and hides `navigator.mediaDevices`
// from such a page: a Live call there never starts, and there is nothing to
// allow. The desktop vouches for these origins on the Chromium command line when
// it launches, which is why a server saved later counts from the next launch.
//
// Loopback needs no vouch: Chromium already trusts `127.0.0.1`, `[::1]` and
// `localhost`. An http address on the open internet is never vouched for either:
// there the session would travel in clear anyway, and the connect form takes
// plain http on a private network only. Pure: tested without Electron.

import environments from "./environments.cjs";

// One reading of "loopback" and "private network" for the desktop: the connect
// form (environments.cjs readHostedWorkspaceLink) takes plain http on the same
// hosts this file vouches for.
const { isLoopbackHost, isPrivateNetworkHost } = environments;

/** The saved servers reached over plain http on a private network, in the order
 * they were saved, without duplicates. An entry with no origin (a folder on this
 * computer), an https address, a loopback address and an http address on the open
 * internet are all left out. */
export function plainHttpServerOrigins(environments) {
  const origins = new Set();
  for (const entry of environments ?? []) {
    if (typeof entry?.origin !== "string") continue;
    let url;
    try {
      url = new URL(entry.origin);
    } catch {
      continue;
    }
    if (url.protocol !== "http:") continue;
    if (!isPrivateNetworkHost(url.hostname) || isLoopbackHost(url.hostname)) continue;
    // Chromium splits the switch on commas: a host holding one would vouch for a
    // second, unrelated origin too.
    if (url.hostname.includes(",")) continue;
    origins.add(url.origin);
  }
  return [...origins];
}

const INSECURE_AS_SECURE = "unsafely-treat-insecure-origin-as-secure";

/** Vouches for plainHttpServerOrigins, keeping any origin already given on the
 * command line. Adds nothing when no saved server needs it, so a normal https
 * install starts with no extra switch. */
export function vouchForPlainHttpServers(commandLine, environments) {
  const origins = plainHttpServerOrigins(environments);
  if (origins.length === 0) return;
  commandLine.appendSwitch(INSECURE_AS_SECURE, [commandLine.getSwitchValue(INSECURE_AS_SECURE), ...origins].filter(Boolean).join(","));
}

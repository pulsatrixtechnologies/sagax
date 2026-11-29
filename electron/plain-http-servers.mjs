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
// there the session would travel in clear anyway, and the desktop asks for an
// https address in the first place. Pure: tested without Electron.

/** A host as Chromium reads one: lower case, no brackets on an IPv6 address, no
 * trailing dot. */
function bareHost(host) {
  return String(host ?? "").trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
}

/** The four octets of a dotted IPv4 address, or null for anything else. */
function ipv4(host) {
  const parts = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!parts) return null;
  const octets = parts.slice(1).map(Number);
  return octets.some((octet) => octet > 255) ? null : octets;
}

/** Loopback: Chromium already treats these pages as secure. */
function isLoopbackHost(host) {
  const name = bareHost(host);
  const v4 = ipv4(name);
  return name === "localhost" || name.endsWith(".localhost") || name === "::1" || (v4 !== null && v4[0] === 127);
}

/** A host only this machine or a network the person runs can reach: loopback, RFC
 * 1918, the carrier-NAT range Tailscale hands out (100.64/10), link-local, their
 * IPv6 equivalents, `*.ts.net`, `*.local`, `*.home.arpa`, and a bare name the
 * local resolver fills in. Any other host is the open internet. */
function isPrivateNetworkHost(host) {
  const name = bareHost(host);
  if (!name) return false;
  const v4 = ipv4(name);
  if (v4) {
    const [a, b] = v4;
    return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
  }
  if (/^\d+(\.\d+){0,3}$/.test(name)) return false; // a public address written badly is not a home name
  if (name.includes(":")) return name === "::1" || /^f[cd][0-9a-f]{0,2}:/.test(name) || /^fe[89ab][0-9a-f]?:/.test(name);
  if (isLoopbackHost(name)) return true;
  if ([".ts.net", ".local", ".home.arpa"].some((suffix) => name.endsWith(suffix))) return true;
  return !name.includes(".") && /^[a-z0-9-]+$/.test(name);
}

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

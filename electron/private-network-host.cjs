// Which hosts are on a network the person runs, for the desktop and the
// external MCP process (scripts/mcp-server.ts): one reading of "loopback" and
// "private network". The connect form takes plain http on these hosts
// (environments.cjs readHostedWorkspaceLink), the desktop vouches for them to
// Chromium (plain-http-servers.mjs), and the MCP process reaches a server there
// over plain http (upstream 4763). Pure: tested without Electron.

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
 * local resolver fills in. Any other host is the open internet, a one-label name
 * with a trailing dot included ("nas."): it is absolute, so the local search
 * list never fills it in and public DNS answers it. Pass the host as parsed
 * (`URL.hostname`), before bareHost drops that dot. */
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
  const absolute = String(host ?? "").trim().endsWith(".");
  return !absolute && !name.includes(".") && /^[a-z0-9-]+$/.test(name);
}

module.exports = { bareHost, isLoopbackHost, isPrivateNetworkHost };

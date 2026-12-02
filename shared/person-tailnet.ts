// A person's own tailnet (Settings > My connections > Tailscale, #5795).
// Decided on 2026-11-30 (D-20261130-005): a person's bots must reach
// MCP servers living on that person's tailnet. The join is per person: one
// node runs in their own environment, and only their personal MCP servers go
// through it. Another person's bots never see this tailnet.
//
// Pure rules and views only, no node imports: the server, the desktop UI and
// iOS read the same ones, so what is allowed and what is shown cannot drift.

/** MagicDNS names of a tailnet end with this suffix. */
export const TS_NET_SUFFIX = ".ts.net";

/** The address ranges Tailscale hands its nodes (RFC 6598 CGNAT block and
 * the Tailscale ULA range). Nothing else on the internet uses them. */
export const TAILNET_V4_RANGE = "100.64.0.0/10";
export const TAILNET_V6_RANGE = "fd7a:115c:a1e0::/48";

/** How the person's node reads on their own screen. Secrets never appear:
 * an auth key is stored sealed and only ever named by its last characters. */
export type PersonTailnetPhase = "disconnected" | "starting" | "connected" | "error";

export interface PersonTailnetDevice {
  /** Hostname on the tailnet (MagicDNS name when the node has one). */
  name: string;
  /** Tailnet addresses the node holds. */
  addresses: string[];
  /** True while a tailnet admin still has to approve this device. */
  pendingApproval?: boolean;
}

export interface PersonTailnetView {
  phase: PersonTailnetPhase;
  /** The node on the tailnet while starting or connected. */
  device: PersonTailnetDevice | null;
  /** Redacted hint about the stored credential (last 4 of the key). */
  hint: string | null;
  /** A plain reason the person can act on. Never Tailscale's own text:
   * its stderr carries auth keys and node names. */
  error: string | null;
  /** True while a node runs for this person, so their MCP servers can use it. */
  proxied: boolean;
}

/** Before the person has connected anything. */
export function emptyPersonTailnetView(): PersonTailnetView {
  return { phase: "disconnected", device: null, hint: null, error: null, proxied: false };
}

/** Last four characters of a credential, for a hint. Never the whole thing. */
export function tailnetCredentialHint(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length <= 4) return "saved";
  return trimmed.slice(-4);
}

/** An IPv4 dotted quad to its four octets, or null. */
function ipv4Octets(address: string): number[] | null {
  const parts = address.split(".");
  if (parts.length !== 4) return null;
  const octets: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const value = Number(part);
    if (value > 255) return null;
    octets.push(value);
  }
  return octets;
}

/** An IPv6 address split into its eight 16-bit groups, `::` expanded,
 * a trailing IPv4 quad folded in. Lowercase hex, or null when not IPv6. */
function ipv6Groups(address: string): string[] | null {
  const text = address.toLowerCase().replace(/^\[|\]$/g, "");
  if (!text.includes(":")) return null;
  const [head, tail, ...rest] = text.split("::");
  if (rest.length) return null;
  const endsWithCompressed = tail !== undefined;
  const split = (part: string): string[] | null => {
    if (part === "") return [];
    const groups = part.split(":");
    const last = groups[groups.length - 1];
    if (last !== undefined && last.includes(".")) {
      const octets = ipv4Octets(last);
      if (!octets) return null;
      const high = ((octets[0]! << 8) | octets[1]!).toString(16);
      const low = ((octets[2]! << 8) | octets[3]!).toString(16);
      return [...groups.slice(0, -1), high, low];
    }
    for (const group of groups) if (!/^[0-9a-f]{1,4}$/.test(group)) return null;
    return groups;
  };
  const front = split(head ?? "");
  if (front === null) return null;
  if (!endsWithCompressed) {
    if (front.length !== 8) return null;
    return front.map((group) => group.padStart(4, "0"));
  }
  const back = split(tail ?? "");
  if (back === null) return null;
  const missing = 8 - front.length - back.length;
  if (missing < 0) return null;
  return [...front, ...Array.from({ length: missing }, () => "0000"), ...back].map((group) => group.padStart(4, "0"));
}

/** True for an address Tailscale gives a node: 100.64.0.0/10 or
 * fd7a:115c:a1e0::/48. */
export function isTailnetAddress(address: string): boolean {
  const text = address.trim().replace(/^\[|\]$/g, "");
  const octets = ipv4Octets(text);
  if (octets) return octets[0] === 100 && (octets[1]! & 0xc0) === 64;
  const groups = ipv6Groups(text);
  if (!groups) return false;
  return groups[0] === "fd7a" && groups[1] === "115c" && groups[2] === "a1e0";
}

/** True when this host belongs to a tailnet: a MagicDNS name ending in
 * `.ts.net`, or an address in one of Tailscale's own ranges. A name is
 * looked at, never resolved: the server's resolver cannot see a tailnet's
 * MagicDNS, and a tailnet host must not be answered by the public DNS. */
export function isTailnetHost(host: string): boolean {
  const name = host.trim().toLowerCase().replace(/\.$/, "");
  if (!name) return false;
  if (name.endsWith(TS_NET_SUFFIX) && name.length > TS_NET_SUFFIX.length + 1) return true;
  return isTailnetAddress(name);
}

/** The tailnet host of a URL, or null when the URL is not aimed at a
 * tailnet (or cannot be parsed). */
export function tailnetHostOf(url: string): string | null {
  try {
    const host = new URL(url).hostname.replace(/^\[|\]$/g, "");
    return isTailnetHost(host) ? host : null;
  } catch {
    return null;
  }
}

/** What to say when a tailnet address has no node of its own yet. */
export const TAILNET_CONNECT_FIRST = "This address is on a Tailscale tailnet: connect your tailnet under Tailscale first, then add this server.";

/** Why this address cannot be used as a personal MCP server right now, or
 * null. A tailnet address is for the person whose node is on that tailnet:
 * without their node the server has no way to reach it, and one person's
 * node is never another's. */
export function personTailnetRefusal(url: string, nodeConnected: boolean): string | null {
  if (!tailnetHostOf(url)) return null;
  if (nodeConnected) return null;
  return TAILNET_CONNECT_FIRST;
}

/** Why a tailnet address could not be used by a node: a closed set, so a
 * person reads a reason and a raw Tailscale line (which carries auth keys)
 * never reaches them or the log. */
export type PersonTailnetFailure =
  | "not-installed"
  | "not-running"
  | "bad-key"
  | "needs-approval"
  | "no-tailnet"
  | "unknown";

/** A plain reason the person can act on. */
export function explainPersonTailnetFailure(reason: PersonTailnetFailure): string {
  switch (reason) {
    case "not-installed":
      return "Tailscale is not installed on this server, so a tailnet node cannot run here: ask the server's operator to install it, or add an https address on the public internet.";
    case "not-running":
      return "The tailnet node could not start on this server. Try again, or ask the server's operator to look at Tailscale.";
    case "bad-key":
      return "Tailscale refused this auth key: mint a fresh one (ephemeral and tagged is safest) and paste it again.";
    case "needs-approval":
      return "Your tailnet still needs a Tailscale admin to approve this device before your bots can reach it.";
    case "no-tailnet":
      return "This node joined but has no tailnet address yet: check that the key belongs to the tailnet you mean.";
    default:
      return "Tailscale did not answer as expected. Check your tailnet's admin console, or paste another auth key.";
  }
}

/** Read Tailscale's own words into one of the reasons above, without ever
 * repeating them (an auth key can ride in them). */
export function classifyPersonTailnetOutput(text: string): PersonTailnetFailure {
  const lower = text.toLowerCase();
  if (/needs.?machine.?auth|awaiting.?approval|needs.?approval|not permitted by the acl|acl|policy/.test(lower)) return "needs-approval";
  if (/not logged in|invalid|expired|bad request|unauthorized|forbidden|malformed|auth.?key/.test(lower)) return "bad-key";
  if (/is tailscale running|tailscaled|connection refused|no such file|not found|address already in use/.test(lower)) return "not-running";
  if (/no tailscale address|no state|logged out/.test(lower)) return "no-tailnet";
  return "unknown";
}

// Where one person's own MCP server may live: names, ranges and addresses
// only, no DNS and no person state, so the add form, the turn's mount, the
// capabilities list and the tests all answer the same question the same way.
//
// A tailnet destination is the one private destination a person's own bots may
// reach. It belongs to that person, Sagax reaches it only through that
// person's own node (server/bots/bot-tailscale.ts), and WireGuard already
// carries it, so `http://` is allowed there and nowhere else. Every other
// private address stays refused: the engine connects from the Sagax host, and
// there a private address means the host's own neighbours.
import { isIP } from "node:net";

/** The range a tailnet hands its addresses from (RFC 6598, carrier-grade NAT). */
export const TAILNET_V4 = "100.64.0.0/10";
/** The range a tailnet hands its IPv6 addresses from. */
export const TAILNET_V6 = "fd7a:115c:a1e0::/48";
/** MagicDNS names of a tailnet: `<machine>.<tailnet>.ts.net`. */
export const TS_NET_SUFFIX = ".ts.net";

/** The host of an address, without brackets or a port, lowercased. Empty when
 * the address cannot be read: the caller says why. */
export function urlHost(value: string): string {
  try {
    return new URL(value.trim()).hostname.toLowerCase().replace(/^\[|\]$/g, "");
  } catch {
    return "";
  }
}

/** An address a tailnet handed out. */
export function isTailnetAddress(address: string): boolean {
  const raw = address.trim().replace(/^\[|\]$/g, "");
  const family = isIP(raw);
  if (family === 4) {
    const [first, second] = raw.split(".").map((part) => Number(part));
    return first === 100 && second !== undefined && second >= 64 && second <= 127;
  }
  if (family === 6) {
    const groups = ipv6Groups(raw);
    return Boolean(groups) && groups![0] === 0xfd7a && groups![1] === 0x115c && groups![2] === 0xa1e0;
  }
  return false;
}

/** A MagicDNS name of a tailnet. The host's own DNS may not know it: only the
 * person's node resolves it, so a name like this is never judged by a failed
 * lookup on the host. */
export function isTailnetHostname(hostname: string): boolean {
  const name = hostname.trim().toLowerCase().replace(/\.$/, "");
  if (!name.endsWith(TS_NET_SUFFIX)) return false;
  const labels = name.slice(0, -TS_NET_SUFFIX.length);
  return labels.length > 0 && !labels.startsWith(".");
}

/** Whether this saved address lives on a tailnet, from its text alone: a
 * MagicDNS name or an address in a tailnet range. A plain name that only
 * resolves into a tailnet is found by the address check (it needs DNS). */
export function urlOnTailnet(value: string): boolean {
  const host = urlHost(value);
  return isTailnetHostname(host) || isTailnetAddress(host);
}

/** The key of one person's own address check. The same address answers per
 * person and never for everyone on the server at once: their tailnet is theirs,
 * and another person's turn must not read it as reachable. A person with no id
 * (a plugin's own server) keeps its own entry. The separator is written as an
 * escape: a NUL typed as a byte would make this file binary and its diff
 * unreadable, and a person's id can hold no character that a url cannot. */
export function personalHostCheckKey(principalId: string | null | undefined, url: string): string {
  return `${principalId?.trim().toLowerCase() ?? ""}\u0000${url}`;
}

/** A textual IPv6 address as its eight groups, `::` filled in. Null when the
 * text is not an IPv6 address this rule can read. */
function ipv6Groups(value: string): number[] | null {
  const raw = value.toLowerCase().split("%")[0] ?? "";
  if (!raw.includes(":")) return null;
  const halves = raw.split("::");
  if (halves.length > 2) return null;
  const read = (side: string): number[] | null => {
    if (!side) return [];
    const groups: number[] = [];
    for (const part of side.split(":")) {
      if (/^[0-9a-f]{1,4}$/.test(part)) {
        groups.push(Number.parseInt(part, 16));
        continue;
      }
      // the low four bytes of a mapped address (`::ffff:100.64.0.1`): two groups
      if (isIP(part) === 4) {
        const bytes = part.split(".").map((octet) => Number(octet));
        groups.push((bytes[0]! << 8) | bytes[1]!, (bytes[2]! << 8) | bytes[3]!);
        continue;
      }
      return null;
    }
    return groups;
  };
  const head = read(halves[0] ?? "");
  if (!head) return null;
  if (halves.length === 1) return head.length === 8 ? head : null;
  const tail = read(halves[1] ?? "");
  if (!tail) return null;
  const missing = 8 - head.length - tail.length;
  // `::` stands for at least one whole group, and never for none.
  if (missing < 1) return null;
  return [...head, ...Array.from({ length: missing }, () => 0), ...tail];
}

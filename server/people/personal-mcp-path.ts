// Where one person's own MCP server may live: names, ranges and addresses
// only, no DNS and no person state, so the add form, the turn's mount, the
// capabilities list and the tests all answer the same question the same way.
//
// Two private destinations belong to the person and to nobody else: their own
// tailnet and their own computer. The tailnet is reached only through that
// person's own node (server/bots/bot-tailscale.ts), and WireGuard already
// carries it, so `http://` is allowed there. Their computer's loopback is
// reached only through their own desktop tunnel (server/desktop/desktop-egress.ts),
// which opens the port there. Two more are theirs only when they chose that path
// for the server (`via`, #9928): a port of a computer they enrolled for remote
// access, and an address of their private network, opened from their own
// computer. Every other private address stays refused: the
// engine connects from the Sagax host, and there a private address means the
// host's own neighbours.
//
// Which text is a tailnet address is one rule for the whole server, read from
// `shared/phone-transport.ts` (the same answer the phone transport gives for an
// inbound connection), and which text is this machine is one rule too, read from
// `server/media/media-proxy-guard.ts`: never a second copy that can drift. This
// file adds the names, the ranges as text and the per person key, and takes a
// bare host: `urlHost` has already left the brackets and the port out.
import { urlOnPrivateNetwork, type PersonalMcpVia } from "../../shared/personal-mcp-via.ts";
import { isTailnetAddress } from "../../shared/phone-transport.ts";
import { isLoopbackMediaHost } from "../media/media-proxy-guard.ts";

export { isTailnetAddress };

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
 * resolves into a tailnet is not one: the host would dial it, so the address
 * check refuses it as a private address. */
export function urlOnTailnet(value: string): boolean {
  const host = urlHost(value);
  return isTailnetHostname(host) || isTailnetAddress(host);
}

/** The name a server on the person's own computer is handed to the engine
 * under. Loopback is dialled by the machine that makes the call, so
 * `127.0.0.1` would dial the Sagax host. This name is answered by that
 * person's desktop tunnel only, which opens the port on their computer: it sits
 * under `.invalid`, which no DNS ever answers, and the url writes it with a
 * final dot (`PERSON_LOCAL_MCP_DIAL_HOST`), so no search domain is ever added
 * to it either. An engine that skipped the proxy would fail to resolve it,
 * never reach a machine. Nothing outside that tunnel ever sees it. */
export const PERSON_LOCAL_MCP_HOST = "person-local.sagax.invalid";
/** The same name as a url writes it: fully qualified. */
export const PERSON_LOCAL_MCP_DIAL_HOST = `${PERSON_LOCAL_MCP_HOST}.`;

/** Loopback: this computer, and never another one (`localhost` and its
 * subnames, `127.0.0.0/8`, `::1`, and those written IPv4-mapped). */
export function isLoopbackAddress(address: string): boolean {
  return isLoopbackMediaHost(address.trim().replace(/^\[|\]$/g, ""));
}

/** Whether this saved address is a port on the person's own computer, from its
 * text: loopback, answered by their desktop tunnel and by nobody else's. A name
 * whose DNS answers loopback is not one: the host would dial it. */
export function urlOnOwnComputer(value: string): boolean {
  return isLoopbackAddress(urlHost(value));
}

/** How a turn reaches one saved address for one person:
 * - `tailnet`: through that person's own node, never from the Sagax host;
 * - `computer`: through that person's own desktop tunnel, on their computer;
 * - `enrolled`: through that person's own remote session on the computer they
 *   chose, on its loopback;
 * - `network`: through that person's own desktop tunnel, which opens an address
 *   of the network their computer is on;
 * - `host`: the Sagax host dials it itself, so the private address guard judges
 *   whatever the host's DNS answers for it.
 *
 * The one answer the address check (`personalMcpAddressAnswer`) and the turn's
 * mount both read, so a check can never pass an address for one path while the
 * mount sends it down another. It reads the TEXT of the address and the
 * person's node only, never DNS: an ordinary name whose DNS answers with a
 * tailnet or a loopback address is dialled by the host, and the guard refuses
 * it as private. An address in a tailnet range is never public, so it is theirs
 * or nobody's; a loopback one names the machine that dials, so only their own
 * computer may. A MagicDNS name goes through their node while it is connected
 * and this launch has a path into their network (`dialable`; an add form leaves
 * it out). With no node, or with no path, it is what it was before this rule: a
 * public name (a Tailscale Funnel) the host dials when its DNS says it is
 * public, so a launch that cannot reach their network never takes away a public
 * address a person already used. */
export type PersonalMcpRoute = "tailnet" | "computer" | "enrolled" | "network" | "host";

export function personalMcpRoute(url: string, person: { tailnet: boolean; dialable?: boolean; via?: PersonalMcpVia }): PersonalMcpRoute {
  const host = urlHost(url);
  // the path they chose, for an address that fits it and for no other
  if (person.via && urlFitsVia(url, person.via)) return person.via.path;
  if (isLoopbackAddress(host)) return "computer";
  if (isTailnetAddress(host)) return "tailnet";
  if (isTailnetHostname(host) && person.tailnet && person.dialable !== false) return "tailnet";
  return "host";
}

/** Whether an address is one the chosen path may carry: the loopback of the
 * enrolled computer, or an address of a private network. */
export function urlFitsVia(url: string, via: PersonalMcpVia): boolean {
  return via.path === "enrolled" ? urlOnOwnComputer(url) : urlOnPrivateNetwork(url);
}

/** The url the engine is handed for a saved address on the person's own
 * computer: the same port, path and query, under the name their desktop tunnel
 * answers. Any other address is handed over as it was saved. */
export function personalMcpDialUrl(url: string): string {
  if (!urlOnOwnComputer(url)) return url;
  try {
    const parsed = new URL(url);
    parsed.hostname = PERSON_LOCAL_MCP_DIAL_HOST;
    return parsed.toString();
  } catch {
    return url;
  }
}

/** Whether a proxy destination is that name: the egress proxy opens it on the
 * person's own computer, for a port their turn mounted, and their network
 * option governs it like every connection through that computer (off: nothing
 * is asked of their desktop). */
export function isPersonLocalMcpHost(host: string): boolean {
  return host.trim().toLowerCase().replace(/\.$/, "") === PERSON_LOCAL_MCP_HOST;
}

/** The header a call of the tailnet route presents: the route key of the path's
 * person. Each conversation is handed one value and keeps it, and a key is
 * bound to its person, not to that conversation: it opens any path that person
 * holds and no path of anyone else (server/people/personal-mcp-route.ts). It
 * rides in a mounted server's headers and is part of an engine's launch
 * contract like any header of theirs, so an engine never outlives its key. It
 * is for that route only: this server's own client posts nowhere but the
 * origin it was mounted for (server/mcp/mcp-http.ts), and a redirect that
 * leaves that origin goes without it (server/public-fetch.ts). */
export const TAILNET_ROUTE_KEY_HEADER = "x-sagax-route-key";

/** One chosen path as text: the same address on two computers is two servers. */
export function personalMcpViaKey(via: PersonalMcpVia | undefined): string {
  return !via ? "" : via.path === "enrolled" ? `enrolled:${via.hostId}` : via.path;
}

/** The key of one person's own address check. The same address answers per
 * person and never for everyone on the server at once: their tailnet is theirs,
 * and another person's turn must not read it as reachable. A person with no id
 * (a plugin's own server) keeps its own entry. The separator is written as an
 * escape: a NUL typed as a byte would make this file binary and its diff
 * unreadable, and a person's id can hold no character that a url cannot. */
export function personalHostCheckKey(principalId: string | null | undefined, url: string, via?: PersonalMcpVia): string {
  const path = via ? `\u0000${personalMcpViaKey(via)}` : "";
  return `${principalId?.trim().toLowerCase() ?? ""}\u0000${url}${path}`;
}

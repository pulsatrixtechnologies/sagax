// The one address check of a person's own MCP server, and the refusals it says.
//
// Leaf module: it names no server module beyond the address path helpers, so
// a fetch, an mcp or a vault file can run the check without joining the loop
// around person-connections (#9262).
import type { LookupAddress } from "node:dns";
import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";

import type { PersonalMcpVia } from "../../shared/personal-mcp-via.ts";
import { isPublicDomainAddress } from "../custom-domain.ts";
import { isTailnetHostname, personalMcpRoute, urlHost, type PersonalMcpRoute } from "./personal-mcp-path.ts";

const PRIVATE_ADDRESS_REFUSAL = "A personal MCP server must be on the public internet: this address is private to the server's network.";
/** Said the same way wherever a tailnet address meets a person who has no node
 * of their own on that network yet. */
export const PERSONAL_MCP_TAILNET_REFUSAL = "That address is on a Tailscale network: your bots reach it only through your own network, so connect Tailscale first (Connections > Tailscale).";
/** Said when the network is theirs and connected, but this launch has no path to
 * it: the route (server/people/personal-mcp-route.ts) is attached only for an
 * install that has server environments to dial through. The address stays saved
 * and stays out of the turns until that path is open, never mounted onto an
 * address this host cannot join. */
export const PERSONAL_MCP_TAILNET_ROUTE_REFUSAL = "That address is on your Tailscale network, and this server cannot open a path to it yet: your server keeps it saved and does not mount it for now.";

/** Said wherever an address on the person's own computer meets a person whose
 * computer is not connected to this server right now. It names what to do
 * rather than refusing in silence; once their computer is back, the same
 * address saves and mounts. */
export const PERSONAL_MCP_LOCAL_REFUSAL = "That address is on your own computer: your bots reach it only through Sagax running there, so start Sagax on that computer and connect it first (Settings > My connections shows it connected).";
/** Said when their computer is connected and its option "Route traffic through
 * this computer" is off: the option governs every connection a bot makes
 * through their computer, this one included, and it is theirs to turn on. */
export const PERSONAL_MCP_LOCAL_NETWORK_REFUSAL = "That address is on your own computer, and \"Route traffic through this computer\" is off: turn it on in your computer's settings in Sagax so your bots can reach it.";
/** Said when the Sagax app on their computer is from before it could open a
 * port of that computer for its own person: it refuses every such call. */
export const PERSONAL_MCP_LOCAL_OUTDATED_REFUSAL = "That address is on your own computer, and the Sagax app there is too old to reach it: update Sagax on that computer.";

/** The same for the two paths a person chooses (#9928). */
const PERSONAL_MCP_ENROLLED_REFUSAL = "That server runs on a computer you enrolled for remote access, which is not answering right now or is no longer one of yours: turn it on, or choose another computer.";
const PERSONAL_MCP_NOT_ALLOWED_REFUSAL = "Your rule for that computer keeps your bots out of it: change it in Remote sessions so they can reach this server.";
const PERSONAL_MCP_NETWORK_REFUSAL = "That address is on your private network: your bots reach it only through Sagax running on your computer, which is not connected to this server.";
const PERSONAL_MCP_NETWORK_ROUTING_REFUSAL = "That address is on your private network, and \"Route traffic through this computer\" is off: turn it on in your computer's settings in Sagax so your bots can reach it.";

/** Which refusal this is, as a code a screen words in its own language: the
 * capabilities row and the My connections row say *why* an address is out, so
 * an address on their network that is off, with no path yet, or on their own
 * computer while that computer is away, is never labelled as an address
 * private to this server (different facts, different things for the person to
 * do). */
export type PersonalMcpRefusalReason = "private_address" | "tailnet_off" | "route_not_ready" | PersonalMcpComputerRefusal | PersonalMcpViaRefusal;
/** Why a port on the person's own computer is out of their turns: their
 * computer is not connected (`computer_off`), its option "Route traffic through
 * this computer" is off (`computer_network_off`), or the app on it is from
 * before it could open such a port (`computer_outdated`). */
export type PersonalMcpComputerRefusal = "computer_off" | "computer_network_off" | "computer_outdated";
/** Why a path the person chose is closed: the enrolled computer is offline or no
 * longer theirs (`enrolled_off`), their rule for the computer that carries the
 * path keeps the bot out (`path_not_allowed`), their own computer is not
 * connected (`network_computer_off`) or routes no traffic for their bots
 * (`network_routing_off`). */
export type PersonalMcpViaRefusal = "enrolled_off" | "path_not_allowed" | "network_computer_off" | "network_routing_off";
/** Why a turn left one of the person's own servers out: a refusal of the address
 * check, `computer_only` (an address on their own computer, in a turn that
 * does not work on that computer) or `computer_engine` (an address on their own
 * computer, for an engine that cannot reach that computer: no `ownComputerMcp`).
 * Said once in the turn's MCP section. */
export type PersonalMcpLeftOutReason = PersonalMcpRefusalReason | "computer_only" | "computer_engine";

export interface PersonalMcpRefusal {
  /** the sentence for the person who saved or mounted the address */
  message: string;
  /** the same fact as a code, for a row that has its own words; null when
   * none of the reasons fits (an address that does not resolve at all) */
  reason: PersonalMcpRefusalReason | null;
}

function refusal(message: string, reason: PersonalMcpRefusalReason | null): PersonalMcpRefusal {
  return { message, reason };
}

/** The answer for a destination that belongs to that person's own network:
 * theirs when their node is on it, and mounted only when this launch can dial
 * it for them. `dialable` is asked by a mount and left out when a person saves
 * an address, so saving is never held back by a path that is not up yet. */
function tailnetAnswer(tailnet: boolean | undefined, dialable: boolean | undefined): PersonalMcpRefusal | null {
  if (!tailnet) return refusal(PERSONAL_MCP_TAILNET_REFUSAL, "tailnet_off");
  return dialable === false ? refusal(PERSONAL_MCP_TAILNET_ROUTE_REFUSAL, "route_not_ready") : null;
}

/** The answer for a port on that person's own computer: theirs to use while
 * their computer is connected to this server, routes traffic for their bots and
 * runs an app that opens such a port, and saved-but-unmounted at any other
 * moment, with the reason. `ownComputer` is read per person from their own
 * desktop tunnel and their own option
 * (server/index-leaves/personalOwnComputer.ts), so one person's computer is
 * never another person's route. */
const OWN_COMPUTER_REFUSAL: Record<PersonalMcpComputerRefusal, string> = {
  computer_off: PERSONAL_MCP_LOCAL_REFUSAL,
  computer_network_off: PERSONAL_MCP_LOCAL_NETWORK_REFUSAL,
  computer_outdated: PERSONAL_MCP_LOCAL_OUTDATED_REFUSAL,
};
function ownComputerAnswer(ownComputer: boolean | PersonalMcpComputerRefusal | undefined): PersonalMcpRefusal | null {
  if (ownComputer === true) return null;
  const reason = ownComputer || "computer_off";
  return refusal(OWN_COMPUTER_REFUSAL[reason], reason);
}

const VIA_REFUSAL: Record<PersonalMcpViaRefusal, string> = {
  enrolled_off: PERSONAL_MCP_ENROLLED_REFUSAL,
  path_not_allowed: PERSONAL_MCP_NOT_ALLOWED_REFUSAL,
  network_computer_off: PERSONAL_MCP_NETWORK_REFUSAL,
  network_routing_off: PERSONAL_MCP_NETWORK_ROUTING_REFUSAL,
};
/** The answer for a path the person chose: open only when this server said so
 * for that person (server/index-leaves/personalViaPath.ts). */
function viaAnswer(route: "enrolled" | "network", state: true | PersonalMcpViaRefusal | undefined): PersonalMcpRefusal | null {
  if (state === true) return null;
  const reason = state ?? (route === "enrolled" ? "enrolled_off" : "network_computer_off");
  return refusal(VIA_REFUSAL[reason], reason);
}

/** What one address check answers: the path a turn takes to the address
 * (`personalMcpRoute`), and why the engine must not connect to it, or null. */
export interface PersonalMcpAddressAnswer {
  route: PersonalMcpRoute;
  refusal: PersonalMcpRefusal | null;
  /** The public address this check let through, for an address the Sagax host
   * dials itself: every connection to that server goes to it, never to a second
   * answer of its name, so a name that answers a private address after the
   * check reaches nothing private (`pinnedFetch`, server/public-fetch.ts). Left
   * out for a refusal, the other routes and a lab. */
  address?: string;
}

export interface PersonalMcpAddressOptions {
  /** a lab or a test: no private rule at all, every address dialled as written */
  allowPrivate?: boolean;
  /** this person's own Tailscale network is up (server/people/personal-tailnet.ts) */
  tailnet?: boolean;
  /** this launch can dial their network for them right now (asked by a mount) */
  dialable?: boolean;
  /** this person's own computer can be asked for one of its ports right now
   * (true), or why not (server/index-leaves/personalOwnComputer.ts) */
  ownComputer?: boolean | PersonalMcpComputerRefusal;
  /** the path this person chose for that server, and whether it is open for
   * them right now or why not (server/index-leaves/personalViaPath.ts) */
  via?: PersonalMcpVia;
  pathState?: true | PersonalMcpViaRefusal;
  /** the address is a person's own saved server: `http://` goes only through
   * their node, never from the host in the clear */
  personal?: boolean;
  lookup?: (hostname: string) => Promise<LookupAddress[]>;
}

/** The one address check of a person's own MCP server, and of every caller that
 * asks whether the Sagax host may connect to an address (a plugin's own server,
 * a public fetch): the route it takes, and the refusal, with the reason that
 * fact carries.
 *
 * The route is `personalMcpRoute`, read from the TEXT of the address: the
 * exception for a person's own network is granted only to an address written
 * as theirs (a tailnet range, or a MagicDNS name while their node is up), and
 * then their node dials it, never the host. Without their node such an address
 * is refused, which is what keeps one person's network out of another
 * person's turns; the reason says it was their network that was not up, not an
 * address private to this server. `dialable` is the second half of a mount's
 * answer: whether this launch can reach that network for them right now
 * (server/index-leaves/personalHostRefusalCached.ts). A loopback address
 * written as such is their own computer, reached through their own desktop
 * tunnel while it can be asked (`ownComputer`), and refused with the reason
 * otherwise (`computer_off`, `computer_network_off`, `computer_outdated`).
 *
 * A path the person chose (`via`) carries only an address that fits it, while
 * `pathState` says it is open for them.
 *
 * Every other address is dialled by the host, so whatever its DNS answers must
 * be public: an ordinary name whose DNS answers with a tailnet address, a
 * loopback, a LAN, a link-local or a reserved one is refused as a private
 * address, node or no node. A MagicDNS name with no node of theirs, or on a
 * launch with no path into their network, is such an address, as before this
 * rule (a Tailscale Funnel is public); when it does not pass, the reason says
 * what is missing: their network, or the path into it. */
export async function personalMcpAddressAnswer(url: string, options: PersonalMcpAddressOptions = {}): Promise<PersonalMcpAddressAnswer> {
  // a chosen path is an answer for a person's own server only
  const via = options.personal ? options.via : undefined;
  // a lab dials every address as written, but never another computer's loopback
  // as its own: the path a person chose stands there too
  if (options.allowPrivate && !via) return { route: "host", refusal: null };
  const route = personalMcpRoute(url, { tailnet: options.tailnet === true, dialable: options.dialable, ...(via ? { via } : {}) });
  const hostname = urlHost(url);
  if (!hostname) return { route, refusal: refusal("That address is not valid.", null) };
  if (route === "tailnet") return { route, refusal: tailnetAnswer(options.tailnet, options.dialable) };
  if (route === "enrolled" || route === "network") return { route, refusal: viaAnswer(route, options.pathState) };
  // their own computer is an answer for a person's own server only: for any other
  // caller (a plugin's own server, a public fetch) loopback is this host's own
  if (route === "computer") return { route, refusal: options.personal ? ownComputerAnswer(options.ownComputer) : refusal(PRIVATE_ADDRESS_REFUSAL, "private_address") };
  // From here the Sagax host dials it itself.
  const named = isTailnetHostname(hostname);
  // Their node is up and this launch has no path into their network: the name
  // is judged as the public address it may be (a Funnel), and when it is not
  // one, what is missing is the path, not their network.
  const notTheirs = !named ? null : options.tailnet ? refusal(PERSONAL_MCP_TAILNET_ROUTE_REFUSAL, "route_not_ready") : refusal(PERSONAL_MCP_TAILNET_REFUSAL, "tailnet_off");
  // a saved `http://` address goes only through their node (urlError)
  if (named && options.personal && new URL(url).protocol !== "https:") return { route, refusal: notTheirs };
  let addresses: string[];
  if (isIP(hostname)) addresses = [hostname];
  else {
    try {
      addresses = (await (options.lookup ?? ((name) => dnsLookup(name, { all: true, verbatim: true })))(hostname)).map((entry) => entry.address);
    } catch {
      return { route, refusal: notTheirs ?? refusal(`The name ${hostname} could not be resolved from the server.`, null) };
    }
  }
  if (addresses.length && addresses.every((address) => isPublicDomainAddress(address))) return { route, refusal: null, address: addresses[0] };
  return { route, refusal: notTheirs ?? refusal(PRIVATE_ADDRESS_REFUSAL, "private_address") };
}

/** The refusal of `personalMcpAddressAnswer`, without the route. */
export async function personalMcpHostRefusalDetail(url: string, options: PersonalMcpAddressOptions = {}): Promise<PersonalMcpRefusal | null> {
  return (await personalMcpAddressAnswer(url, options)).refusal;
}

/** The sentence to say, without the code: for a caller who only shows or
 * throws what the rule already words (the add path, a plugin's own server). */
export async function personalMcpHostRefusal(url: string, options: PersonalMcpAddressOptions = {}): Promise<string | null> {
  return (await personalMcpHostRefusalDetail(url, options))?.message ?? null;
}

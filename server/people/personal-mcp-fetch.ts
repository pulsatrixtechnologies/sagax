// The fetch of one person's own sign-ins (server/mcp/mcp-oauth.ts): the probe
// of an address they saved, its metadata, its authorization server, its token
// endpoint. All of that is fetched on this host, and this host has no node on
// anyone's Tailscale network. So an address written as one of a tailnet is
// never this host's own request: it passes the one address check
// (`personalMcpAddressAnswer`, as a person's own address), and then either
// - the check says the host dials it: a public name under `ts.net` (a
//   Tailscale Funnel) that this host's DNS answers as public, dialed by this
//   host like any other address (below);
// - or the check says their node dials it: the request is spoken through their
//   own node when this launch has a path there (`throughTheirNode`), and it
//   fails here otherwise, with the reason their row words.
// Example: a person whose own node is connected saves
// `http://100.64.0.9:8080/mcp` with OAuth sign-in on a launch that has no path
// into their network. Nothing leaves this host for that address: not the
// probe, not a metadata document, not a token request.
//
// Every other address this host dials itself (D-20261210-018):
// - on a server shared by several people (`shared`), every one of them passes
//   the same address check and is connected to the public address that check
//   let through (`checkedFetch`, server/public-fetch.ts): the saved address,
//   the metadata documents, the authorization server, the registration, token
//   and revocation endpoints. An address on this host, its network, a
//   link-local or metadata address, or one written mapped or NAT64 is refused
//   with the check's own sentence, and nothing is sent to it;
// - on one person's own machine (the desktop app), it is fetched as written:
//   a server on their own computer or network is theirs to sign in to.
// The lab flag is the only exception to both.
import { AddressRefusedError, checkedFetch } from "../public-fetch.ts";
import { PERSONAL_MCP_TAILNET_ROUTE_REFUSAL, personalMcpAddressAnswer, personalMcpPrivateAllowed } from "./person-connections.ts";
import { urlOnTailnet } from "./personal-mcp-path.ts";

export interface PersonalMcpFetchPerson {
  /** their own node is up right now (server/people/personal-tailnet.ts) */
  tailnet: () => boolean;
  /** this launch has a path into their network */
  dialable: () => boolean;
  /** The same request, spoken through their own node. Null when no path could
   * be opened; left out on a launch that has no such path at all. */
  throughTheirNode?: (target: URL, resource: Parameters<typeof fetch>[0], init: RequestInit | undefined) => Promise<Response | null>;
  /** this server is shared by several people (an organization server), read
   * at each request; left out on one person's own machine */
  shared?: () => boolean;
}

function hrefOf(resource: Parameters<typeof fetch>[0]): string {
  return typeof resource === "string" ? resource : resource instanceof URL ? resource.href : resource.url;
}

export function personalMcpFetch(person: PersonalMcpFetchPerson, inner?: typeof fetch): typeof fetch {
  // the platform's fetch is read at each call, so a test that replaces it sees
  // every request this host sends itself
  const plain: typeof fetch = (resource, init) => (inner ?? fetch)(resource, init);
  // what this host dials itself: checked and pinned on a shared server
  const own: typeof fetch = (resource, init) => person.shared?.() ? checkedFetch(resource, init) : plain(resource, init);
  return async (resource, init) => {
    const href = hrefOf(resource);
    // a lab or a test has no private rule at all
    if (personalMcpPrivateAllowed()) return plain(resource, init);
    if (!urlOnTailnet(href)) return own(resource, init);
    const answer = await personalMcpAddressAnswer(href, { tailnet: person.tailnet(), dialable: person.dialable(), personal: true });
    if (answer.refusal) throw new AddressRefusedError(answer.refusal.message);
    if (answer.route === "host") return own(resource, init);
    const answered = await person.throughTheirNode?.(new URL(href), resource, init);
    if (!answered) throw new AddressRefusedError(PERSONAL_MCP_TAILNET_ROUTE_REFUSAL);
    return answered;
  };
}

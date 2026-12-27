// @ts-nocheck
/** The path from a turn on this host into one person's own Tailscale network,
 * wired to this install's server environments: the call is dialed inside their
 * environment, through their own node (server/people/personal-mcp-route.ts,
 * server/sandbox/sandbox-tailnet-dial.ts). Without server environments there is
 * no path, and a tailnet address stays saved and out of the turns.
 *
 * Wired at the first question instead of at boot, from the leaf host every
 * caller already holds: the address check of a mount, and a person's sign-in
 * fetch. Both ask before anything is dialed, so no call can reach the route
 * before its wiring. */
import { attachTailnetRoute, tailnetRouteReady } from "../people/personal-mcp-route.ts";
import { personalMcpViaKey } from "../people/personal-mcp-path.ts";
import type { PersonalMcpVia } from "../../shared/personal-mcp-via.ts";
import { notePersonalTailnetSighting } from "../people/personal-tailnet.ts";
import { tailnetDialSpec } from "../sandbox/sandbox-tailnet-dial.ts";
export type Host = Record<string, any>;

/** Whether this launch can dial a tailnet address for a person. */
export function personalTailnetRouteReady(host: Host): boolean {
  if (tailnetRouteReady()) return true;
  const environments = host.userSandbox;
  if (!environments) return false;
  attachTailnetRoute({
    dial: ({ principalId }) => environments.stdioStream(principalId, tailnetDialSpec()),
    sighted: (principalId) => notePersonalTailnetSighting({
      dataDir: host.DATA_DIR,
      organization: host.IDENTITY?.kind === "perspicax",
      principalId,
    }),
    // asked at every call: a server they removed, turned off or moved answers
    // nothing more, whatever engine still holds its path
    saved: (principalId, server, url) => personalServerStillSaved(host, principalId, server, url),
  });
  return true;
}

/** Whether one person's own list still holds that server, on, at that address
 * and by that path.
 * Their list is read as their mount reads it; an unreadable list holds none. */
export function personalServerStillSaved(host: Host, principalId: string, server: string, url: string, via?: PersonalMcpVia): boolean {
  try {
    const servers = host.personConnections.servers(principalId);
    const held = Object.hasOwn(servers, server) ? servers[server] : undefined;
    return Boolean(held && held.kind === "remote" && held.enabled && held.url === url && personalMcpViaKey(held.via) === personalMcpViaKey(via));
  } catch {
    return false;
  }
}

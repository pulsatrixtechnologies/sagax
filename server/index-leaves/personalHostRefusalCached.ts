// @ts-nocheck
/** personalHostRefusalCached (#1388). Pure move from server/index.ts. */
import { personalHostCheckKey } from "../people/personal-mcp-path.ts";
import { personalMcpHostRefusal, personalMcpPrivateAllowed } from "../people/person-connections.ts";
import { personalTailnetConnected } from "../people/personal-tailnet.ts";
export type Host = Record<string, any>;

export function createPersonalHostRefusalCached(getHost: () => Host): any {
async function personalHostRefusalCached(url: string, principalId?: string | null) {
  const host = getHost();

  // Answered per person, and cached per person: their Tailscale network is
  // theirs, so the same address is reachable in one person's turn and refused
  // in another's (server/people/personal-tailnet.ts).
  const key = personalHostCheckKey(principalId, url);
  const seen = host.personalHostChecks.get(key);
  if (seen && Date.now() - seen.at < 5 * 60_000) return seen.refused;
  const tailnet = personalTailnetConnected({
    dataDir: host.DATA_DIR,
    organization: host.IDENTITY?.kind === "perspicax",
    principalId,
  });
  // Whether this launch can dial a tailnet address for this person: the route
  // lot attaches that path (a call that starts on the host and ends inside
  // their own environment, docs/plans/2026-12-01-personal-mcp-tailnet.md), and
  // only then does a launcher set this. Without it a tailnet address is saved
  // and stays out of the turns, so a turn is never handed a server whose calls
  // cannot be answered.
  const dialable = host.tailnetRouteReady === true;
  const refused = Boolean(await personalMcpHostRefusal(url, {
    allowPrivate: personalMcpPrivateAllowed(),
    tailnet,
    dialable,
  }));
  if (host.personalHostChecks.size > 500) host.personalHostChecks.clear();
  host.personalHostChecks.set(key, { at: Date.now(), refused });
  return refused;

}
  return personalHostRefusalCached;
}

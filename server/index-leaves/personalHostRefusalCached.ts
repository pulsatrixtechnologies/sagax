// @ts-nocheck
/** personalHostRefusalCached (#1388). Pure move from server/index.ts. */
import { personalHostCheckKey } from "../people/personal-mcp-path.ts";
import { personalMcpHostRefusalDetail, personalMcpPrivateAllowed } from "../people/person-connections.ts";
import { personalTailnetConnected } from "../people/personal-tailnet.ts";
import type { PersonalMcpRefusalReason } from "../people/person-connections.ts";
export type Host = Record<string, any>;

/** The reason of an answer already in this host's cache, for a screen that has
 * its own words (`server/capabilities/capabilities.ts`, My connections):
 * undefined when the address is allowed or nothing was checked for this person
 * and address yet, which a screen reads the same way (nothing to say). */
export function personalHostRefusalReasonCached(host: Host, principalId: string | null | undefined, url: string): PersonalMcpRefusalReason | undefined {
  const seen = host.personalHostChecks.get(personalHostCheckKey(principalId, url));
  if (!seen?.refused) return undefined;
  // a refusal none of the three reasons covers (a name this server cannot
  // resolve) keeps the word it had: an address this server cannot reach
  return seen.reason ?? "private_address";
}

export function createPersonalHostRefusalCached(getHost: () => Host): any {
async function personalHostRefusalCached(url: string, principalId?: string | null) {
  const host = getHost();

  // Answered per person, and cached per person: their Tailscale network is
  // theirs, so the same address is reachable in one person's turn and refused
  // in another's (server/people/personal-tailnet.ts).
  const key = personalHostCheckKey(principalId, url);
  // Whether this launch can dial a tailnet address for this person: the route
  // lot attaches that path (a call that starts on the host and ends inside
  // their own environment, docs/plans/2026-12-01-personal-mcp-tailnet.md), and
  // only then does a launcher set this. Without it a tailnet address is saved
  // and stays out of the turns, so a turn is never handed a server whose calls
  // cannot be answered.
  // It is asked before the cache is read, because it is the one fact here that
  // changes while the server runs: a boot that checked an address before the
  // path arrived would otherwise keep that refusal for five minutes and leave a
  // connected person unmounted. Their own node is not such a fact, so the five
  // minutes stand for it.
  const dialable = host.tailnetRouteReady === true;
  const seen = host.personalHostChecks.get(key);
  const staleWithoutPath = seen?.reason === "route_not_ready" && dialable;
  if (seen && !staleWithoutPath && Date.now() - seen.at < 5 * 60_000) return seen.refused;
  const tailnet = personalTailnetConnected({
    dataDir: host.DATA_DIR,
    organization: host.IDENTITY?.kind === "perspicax",
    principalId,
  });
  // The reason travels with the answer: an address on their network that is
  // off, or that has no path on this launch yet, is not "an address private to
  // this server", and the capabilities row and their own row say which it is.
  const answer = await personalMcpHostRefusalDetail(url, {
    allowPrivate: personalMcpPrivateAllowed(),
    tailnet,
    dialable,
  });
  const refused = Boolean(answer);
  if (host.personalHostChecks.size > 500) host.personalHostChecks.clear();
  host.personalHostChecks.set(key, { at: Date.now(), refused, reason: answer?.reason ?? null });
  return refused;

}
  return personalHostRefusalCached;
}

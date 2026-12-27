// @ts-nocheck
/** personalHostRefusalCached (#1388). Pure move from server/index.ts. */
import { personalHostCheckKey } from "../people/personal-mcp-path.ts";
import type { PersonalMcpVia } from "../../shared/personal-mcp-via.ts";
import { personalViaRouteReady, personalViaState } from "./personalViaPath.ts";
import { personalOwnComputerState } from "./personalOwnComputer.ts";
import { personalTailnetRouteReady } from "./personalTailnetRoute.ts";
import { personalMcpAddressAnswer, personalMcpOnTailnet, personalMcpOwnComputer, personalMcpPrivateAllowed } from "../people/person-connections.ts";
import { personalTailnetConnected } from "../people/personal-tailnet.ts";
import type { PersonalMcpRefusalReason } from "../people/person-connections.ts";
import type { PersonalMcpRoute } from "../people/personal-mcp-path.ts";
export type Host = Record<string, any>;

/** One cached answer of the address check, for one person and one address: the
 * route a turn takes to it and, when refused, the reason (a screen words it;
 * null for a refusal none of the reasons covers, a name that does not resolve). */
export interface PersonalHostAnswer {
  route: PersonalMcpRoute;
  refused: boolean;
  reason: PersonalMcpRefusalReason | null;
  /** the public address the check let through, kept with its answer: the mount
   * connects there for as long as the answer is kept, never to a second answer
   * of the name (`PersonalMcpAddressAnswer.address`) */
  address?: string;
}

/** One entry of the host's cache of those answers: when it was asked, and
 * whether this launch had a path into their network then (`dialable`), the one
 * fact here that changes while the server runs. */
export interface PersonalHostCheck extends PersonalHostAnswer {
  at: number;
  dialable?: boolean;
}

/** The reason of an answer already in this host's cache, for a screen that has
 * its own words (`server/capabilities/capabilities.ts`, My connections):
 * undefined when the address is allowed or nothing was checked for this person
 * and address yet, which a screen reads the same way (nothing to say). */
export function personalHostRefusalReasonCached(host: Host, principalId: string | null | undefined, url: string, via?: PersonalMcpVia): PersonalMcpRefusalReason | undefined {
  const seen = host.personalHostChecks.get(personalHostCheckKey(principalId, url, via));
  if (!seen?.refused) return undefined;
  // a refusal none of the reasons covers (a name this server cannot resolve)
  // keeps the word it had: an address this server cannot reach
  return seen.reason ?? "private_address";
}

/** The address check of a turn's mount, answered per person and cached per
 * person, with the route the mount then takes: both come from one evaluation of
 * `personalMcpAddressAnswer`, so the mount never dials an address down a path
 * the check did not judge. */
export function createPersonalHostAnswerCached(getHost: () => Host): (url: string, principalId?: string | null, via?: PersonalMcpVia) => Promise<PersonalHostAnswer> {
async function personalHostAnswerCached(url: string, principalId?: string | null, via?: PersonalMcpVia): Promise<PersonalHostAnswer> {
  const host = getHost();

  // Answered per person, and cached per person: their Tailscale network and
  // their computer are theirs, so the same address is reachable in one
  // person's turn and refused in another's (server/people/personal-tailnet.ts,
  // server/desktop/desktop-tunnels.ts).
  const key = personalHostCheckKey(principalId, url, via);
  // Whether this launch can dial a tailnet address for this person: the path
  // (a call that starts on the host and ends inside their own environment,
  // server/people/personal-mcp-route.ts, docs/plans/2026-12-01-personal-mcp-tailnet.md)
  // is wired when this install has server environments to dial through
  // (personalTailnetRoute.ts). Without it a tailnet address is saved and stays
  // out of the turns, so a turn is never handed a server whose calls cannot be
  // answered.
  // It is asked before the cache is read, because it is the one fact here that
  // changes while the server runs: a boot that checked an address before the
  // path arrived would otherwise keep that answer for five minutes, and leave a
  // connected person unmounted or a name of their network on the host's route.
  // Their own node is not such a fact, so the five minutes stand for it.
  const dialable = personalTailnetRouteReady(host);
  // A port on that person's own computer is answered from their desktop tunnel,
  // a live fact that needs no DNS: it is asked again every time, so a computer
  // that just came back is mounted at once and one that left stops being
  // mounted at once. Its answer is still stored here with its reason, like any
  // other, so their rows read the reason the turn got.
  const onComputer = personalMcpOwnComputer(url);
  const seen = host.personalHostChecks.get(key);
  const staleWithoutPath = seen !== undefined && seen.dialable !== dialable && personalMcpOnTailnet(url);
  // a path the person chose is a live fact too: asked again every time
  if (!onComputer && !via && seen && !staleWithoutPath && Date.now() - seen.at < 5 * 60_000) return { route: seen.route ?? "host", refused: seen.refused, reason: seen.reason ?? null, ...(seen.address ? { address: seen.address } : {}) };
  // their node is asked only for an address written as one of their network's
  const tailnet = personalMcpOnTailnet(url) && personalTailnetConnected({
    dataDir: host.DATA_DIR,
    organization: host.IDENTITY?.kind === "perspicax",
    principalId,
  });
  // The reason travels with the answer: an address on their network that is
  // off, or that has no path on this launch yet, is not "an address private to
  // this server", and the capabilities row and their own row say which it is.
  // A person's own server is `personal` (http only through their node); a
  // plugin's own server (no person) keeps the rule it always had.
  const answer = await personalMcpAddressAnswer(url, {
    allowPrivate: personalMcpPrivateAllowed(),
    tailnet,
    dialable,
    ownComputer: onComputer && personalOwnComputerState(host, principalId),
    personal: Boolean(principalId),
    ...(via ? { via, pathState: !personalViaRouteReady(host, via.path) ? undefined : await personalViaState(host, principalId, via) } : {}),
  });
  const result: PersonalHostAnswer = { route: answer.route, refused: Boolean(answer.refusal), reason: answer.refusal?.reason ?? null, ...(answer.address ? { address: answer.address } : {}) };
  if (host.personalHostChecks.size > 500) host.personalHostChecks.clear();
  host.personalHostChecks.set(key, { at: Date.now(), dialable, ...result });
  return result;

}
  return personalHostAnswerCached;
}

/** The yes or no of the same check, for a caller that only skips a refused
 * address (a plugin's own server, the listing). */
export function createPersonalHostRefusalCached(getHost: () => Host): any {
  const answer = createPersonalHostAnswerCached(getHost);
  return async function personalHostRefusalCached(url: string, principalId?: string | null) {
    return (await answer(url, principalId)).refused;
  };
}

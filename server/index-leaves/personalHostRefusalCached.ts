// @ts-nocheck
/** personalHostRefusalCached (#1388). Pure move from server/index.ts. */
import { personalMcpHostRefusal, personalMcpPrivateAllowed } from "../people/person-connections.ts";
export type Host = Record<string, any>;

export function createPersonalHostRefusalCached(getHost: () => Host): any {
async function personalHostRefusalCached(url: string, principalId = "") {
  const host = getHost();

  // #5795: the answer for a tailnet address depends on the person (their own
  // node, never another's), so their id is part of what is cached.
  const tailnetConnected = Boolean(principalId && host.personalTailnetProxy(principalId, url));
  const seen = host.personalHostChecks.get(`${principalId} ${url}`);
  if (seen && Date.now() - seen.at < 5 * 60_000) return seen.refused;
  const refused = Boolean(await personalMcpHostRefusal(url, { allowPrivate: personalMcpPrivateAllowed(), tailnetConnected }));
  if (host.personalHostChecks.size > 500) host.personalHostChecks.clear();
  host.personalHostChecks.set(`${principalId} ${url}`, { at: Date.now(), refused });
  return refused;

}
  return personalHostRefusalCached;
}

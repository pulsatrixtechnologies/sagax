// @ts-nocheck
/** foreignMcpServerNames (#1388). Pure move from server/index.ts. */
import { isLoopbackMediaHost } from "../media/media-proxy-guard.ts";
import { urlHost } from "../people/personal-mcp-path.ts";
export type Host = Record<string, any>;

export function createForeignMcpServerNames(getHost: () => Host): any {
function foreignMcpServerNames(bot: BotRecord, threadId: string) {
  const host = getHost();
  const { isPrincipalId } = host;

  const out = new Set<string>();
  try {
    for (const name of Object.keys(host.engineMcpServers(bot))) out.add(name);
  } catch {
    // an unreadable configuration names no server
  }
  // #4449: the plugin servers mounted for this turn are not Sagax's own
  for (const name of host.turnPluginMcpServers.get(threadId)?.get(bot.id)?.servers ?? []) out.add(name);
  for (const person of [host.effectiveBotOwner(bot), host.turnSpeakerPrincipals.get(threadId)]) {
    if (!person || !isPrincipalId(person)) continue;
    try {
      for (const name of Object.keys(host.personConnections.servers(person))) out.add(name);
    } catch {
      // a vault that does not open names no server
    }
  }
  return [...out];

}
/** Whether that server does its work on another machine: reached at an address that is not this one, or one of the
 * person's own, which their own environment or computer answers for. */
foreignMcpServerNames.elsewhere = (bot: BotRecord, threadId: string, server: string): boolean => {
  const host = getHost();
  const spec = host.engineMcpServers(bot)[server];
  if (spec) return typeof spec.url === "string" && !isLoopbackMediaHost(urlHost(spec.url));
  return [host.effectiveBotOwner(bot), host.turnSpeakerPrincipals.get(threadId)].some((person) => person && host.isPrincipalId(person) && Object.hasOwn(host.personConnections.servers(person), server));
};
  return foreignMcpServerNames;
}

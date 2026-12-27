import { PLUGIN_CATALOG } from "../../shared/plugin-catalog.ts";
import { RemoteMcpClient } from "../mcp/mcp-http.ts";
import type { StoredRemoteMcpServer } from "../mcp/mcp-registry.ts";
import type { McpOAuthManager } from "../mcp/mcp-oauth.ts";
import type { PersonConnections } from "../people/person-connections.ts";
import { recordsForTurnBot, turnIsRecordsOwners } from "../person-memory/turn-records.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import { Notebook } from "./notebook.ts";

const url = PLUGIN_CATALOG.find(entry => entry.id === "hindsight")?.url;
export let notebook: Notebook | undefined;

function signedLink(name: string, addedAt: number, spec: ConstructorParameters<typeof RemoteMcpClient>[0], manager: McpOAuthManager) {
  if (manager.status(name, spec)?.auth !== "connected") return null;
  return {
    name, addedAt,
    async connect() {
      const specs = { [name]: spec };
      await manager.refreshDue(specs);
      const signed = manager.withAuthHeaders(specs)[name];
      if (!signed || !("url" in signed) || !signed.headers.Authorization) throw Error();
      return new RemoteMcpClient(signed);
    },
  };
}

export function wireNotebook(getHost: () => Record<string, any>) {
  const host = getHost();
  const connections: PersonConnections = host.personConnections;
  const service = new Notebook(host.personSettings, person => {
    for (const [name, server] of Object.entries(connections.servers(person))) {
      if (server.kind !== "remote" || !server.enabled || server.url !== url || server.auth !== "oauth") continue;
      const linked = signedLink(name, server.addedAt, host.personalRemoteSpec(server), host.personOAuth(person));
      if (linked) return linked;
    }
    // On a personal installation the catalog belongs to its sole operator.
    // A shared installation's sign-in must never act as a personal account.
    if (host.IDENTITY.kind !== "perspicax" && person === host.localPrincipalId()) {
      const servers: Record<string, StoredRemoteMcpServer> = host.managedPolicy.filterMcp(host.remoteMcpServers());
      for (const [name, spec] of Object.entries(servers)) {
        if (!spec.enabled || spec.bot || spec.url !== url || spec.disabledTools?.some(tool => tool === "retain" || tool === "recall")) continue;
        const linked = signedLink(name, 0, spec, host.mcpOAuth);
        if (linked) return linked;
      }
    }
    return null;
  }, (id, thread) => {
    const bot = host.store.bot(id);
    if (!bot || bot.memoryEnabled === false || host.store.isConfidentialThread(thread) || host.store.groupByThread(thread)
      || !turnIsRecordsOwners(id, thread) || !recordsForTurnBot(id, thread)) return null;
    const owner = host.effectiveBotOwner(bot);
    const speaker = host.turnSpeakers.get(thread);
    if (speaker && host.orgSpeakerPrincipal(bot, speaker) !== owner) return null;
    return owner || null;
  });
  notebook = service;
  return (auth: RequestAuth, id: string, external?: boolean) => {
    const person = host.actorPrincipalId(auth).trim().toLowerCase();
    const bot = host.store.bot(id);
    if (!person || !bot || host.effectiveBotOwner(bot) !== person) return null;
    return service.choice(person, external);
  };
}

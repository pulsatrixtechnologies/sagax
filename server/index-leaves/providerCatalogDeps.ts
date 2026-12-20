/** What the provider catalog reads (#4329, #5742), for GET
 * /api/me/providers/catalog and the "Runs with" resolver. Moved from
 * server/index.ts; the host's bindings are read per call. */
import { instancesInView } from "../routes/instances.ts";
import type { ProviderCatalogDeps } from "../routes/provider-accounts.ts";
import { installationVoiceKeys } from "./voiceProviderKeys.ts";
export type Host = Record<string, any>;

export function createProviderCatalogDeps(getHost: () => Host): ProviderCatalogDeps {
  return {
    instances: async (auth) => {
      const host = getHost();
      return await instancesInView({
        resetPathCache: host.resetPathCache,
        instancesForViewer: host.instancesForViewer,
        identityKind: () => host.IDENTITY.kind,
        callerCan: host.callerCan,
        memberInstanceView: (instance, viewer) => host.memberInstanceView(instance, viewer),
        clientInstanceView: (instance) => host.clientInstanceView(instance),
      }, auth);
    },
    botsLink: (auth) => {
      const personId = getHost().sessionPrincipal(auth);
      return personId ? getHost().grokBridgeService.view(personId) : null;
    },
    // an Azure resource behind an address row is served by the built in runtime only
    instanceConfigs: () => getHost().providerConfigs(),
    // M-20261119-015: the caller's own sign-in of each account, never another person's
    accountConnected: (auth) => {
      const host = getHost();
      const person = host.sessionPrincipal(auth);
      const logins = host.engineLogins;
      if (host.IDENTITY.kind !== "perspicax" || !logins || !person) return undefined;
      return (instanceId) => {
        const driver = host.instanceConfigs(host.cfg)[instanceId]?.driver;
        if (!driver || !host.isLoginDriver(driver)) return undefined;
        return logins.signedIn(person, driver, "primary", instanceId) && !logins.expired(person, driver, "primary", instanceId);
      };
    },
    computer: (auth) => (auth.kind === "session" ? getHost().desktopLocalModels.announced(getHost().personKey(auth.session)) : null),
    // D-20261215-026, LOT A: Ollama as its own entry, from the same probes
    ollama: (auth) => (auth.kind === "session" ? getHost().desktopLocalModels.ollama(getHost().personKey(auth.session)) : null),
    orgMeansForMembers: () => getHost().voiceModeDeps.orgMeansForMembers?.() === true,
    // #5742 review 2: the installation's ElevenLabs and Fish keys, under the voice's own gate
    installationKeys: (auth) => installationVoiceKeys(getHost(), getHost().sessionPrincipal(auth)),
    // #5742 review 2: who pays, from the verdict GET /api/me/engines words
    turns: (auth) => {
      const host = getHost();
      const person = host.sessionPrincipal(auth);
      if (host.IDENTITY.kind !== "perspicax" || !person || !host.myEngineAccess) return undefined;
      const entries = host.registry.entries();
      return (instanceId) => {
        const entry = entries.find((candidate: { instanceId: string }) => candidate.instanceId === instanceId);
        return entry ? host.myEngineAccess(person, entry).myTurns : undefined;
      };
    },
  };
}

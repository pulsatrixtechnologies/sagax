// @ts-nocheck
/** instancesForViewer (#1388). Pure move from server/index.ts. */
import { localServerAlias } from "../../shared/desktop-local-models.ts";
import { isCompatServerId } from "../config.ts";
import { withoutRefusedModels } from "../models/model-access-refusals.ts";
import { filterPiCatalogByProviders } from "../drivers/pi-key-filter.ts";
import { personSignInState } from "../routes/me-engines.ts";
export type Host = Record<string, any>;

/** The same personal accounts and named servers are visible to the picker
 * and to the media adapters, including legacy servers with a saved owner. */
export function visibleProviderInstances<T extends { instanceId: string }>(host: Host, person: string | null, described: readonly T[]) {
  const compatViewer = host.IDENTITY.kind === "perspicax"
    ? { principalId: person, admin: false }
    : undefined;
  return described
    .filter((instance) => host.personalProviderInstances.visible(instance.instanceId, host.IDENTITY.kind === "perspicax" ? person ?? "" : "solo"))
    // #4415: an account the person took off their own list
    .filter((instance) => !(host.IDENTITY.kind === "perspicax" && host.accountNames?.removed?.(person, instance.instanceId)))
    // #2054: a named OpenAI-compatible server owned by someone else stays out
    // of this viewer's picker (org-wide servers have no owner and stay).
    .filter((instance) => {
      if (!isCompatServerId(instance.instanceId)) return true;
      if (localServerAlias(host.cfg?.instances?.[instance.instanceId]?.config)) return false;
      if (!compatViewer) return true;
      return host.compatServerVisible(host.compatServerOwner(host.cfg.openaiCompatServers, instance.instanceId), compatViewer);
    })
    .map((instance) => {
      const account = host.personalProviderInstances.get(instance.instanceId);
      if (account) return { ...instance, access: "api" as const, providerAccount: { provider: account.provider, serverId: account.serverId } };
      if (person && compatViewer && isCompatServerId(instance.instanceId) && host.compatServerOwner(host.cfg.openaiCompatServers, instance.instanceId) === person) {
        return { ...instance, ownAddress: true };
      }
      return instance;
    });
}

export function createInstancesForViewer(getHost: () => Host): any {
async function instancesForViewer(person: string | null) {
  const host = getHost();

  const owner = host.providerAccountOwner(person);
  // #3519: logged by step and kind of provider, once per cause (never the
  // generic background line at every list)
  if (owner !== null) await host.syncPersonalProvidersInBackground(owner);
  // #4416: an engine that reads a key's own list shows a person the models
  // their own key's account offers, before refusals and filters apply
  // the rows in the viewer's language (#5699 review 2, point 4)
  const described = host.viewerAccountModels ? await host.viewerAccountModels(person, await host.describeInstances(person)) : await host.describeInstances(person);
  const instances = visibleProviderInstances(host, person, withoutRefusedModels(described, (instanceId) => host.refusedModelsFor(person, instanceId)));
  // #2983: solo, pi lists the server's own model servers
  if (host.IDENTITY.kind !== "perspicax") {
    const served = host.overlayModelServers(instances, await host.piModelServersForViewer(null).catch(() => []));
    return withCliToolUpdates(host, host.desktopLocalModels?.overlay(served, person) ?? served);
  }
  // #2024: pi lists the viewer's Perspicax model servers with their thinking levels
  // #3085: pi offers only the providers the viewer's keys (or the
  // organization's, when org-key serves them) really pay for
  const keyed = host.orgOfferedEngines(instances, person).map((instance) => instance.driverKind === "piAgent"
    ? { ...instance, models: filterPiCatalogByProviders(instance.models, host.piKeyProviders.forViewer(person, instance)) }
    : instance);
  const served = host.overlayModelServers(keyed, await host.piModelServersForViewer(person).catch(() => []));
  // #4376: the name the person gave one of their accounts, wherever it shows to them
  // M-20261129-085: the server's own sign-in serves no turn here
  // (engine-credentials.ts): an engine's sign-in state is the person's own
  // verdict, the one GET /api/me/engines words, so Providers and the model
  // menu never disagree (a manager reads `authenticated`; a member's copy drops it)
  const entries = person && host.myEngineAccess ? host.registry.entries() : [];
  const overlaid = host.desktopLocalModels.overlay(served, person).map((instance) => {
    const own = host.accountNames?.get(person, instance.instanceId);
    const entry = entries.find((candidate) => candidate.instanceId === instance.instanceId);
    const authenticated = entry ? personSignInState(host.myEngineAccess(person, entry)) : undefined;
    const named = own ? { ...instance, displayName: own } : instance;
    return authenticated === undefined ? named : { ...named, snapshot: { ...named.snapshot, authenticated } };
  });
  return withCliToolUpdates(host, overlaid);

}
  return instancesForViewer;
}

/** Attach an update offer. Preparing the list never starts an update. */
async function withCliToolUpdates(host: Host, list: any[]) {
  const updates = host.cliToolUpdates;
  if (!updates || !Array.isArray(list)) return list;
  if (typeof updates.prepare === "function") await updates.prepare(list.map((item) => item.instanceId));
  return list.map((instance) => {
    const offer = updates.offer?.(instance.instanceId);
    return offer?.state === "offered" ? { ...instance, cliToolUpdate: offer } : instance;
  });
}

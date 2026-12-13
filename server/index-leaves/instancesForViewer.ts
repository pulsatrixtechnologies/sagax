// @ts-nocheck
/** instancesForViewer (#1388). Pure move from server/index.ts. */
import { localServerAlias } from "../../shared/desktop-local-models.ts";
import { summaryCatalogWriters, summaryMarksOf, type SummaryModel } from "../../shared/summary-choice.ts";
import { withCatalogPictures } from "../../shared/picture-read.ts";
import { isCompatServerId } from "../config.ts";
import { withoutRefusedModels } from "../models/model-access-refusals.ts";
import { filterPiCatalogByProviders } from "../drivers/pi-key-filter.ts";
import { personSignInState } from "../routes/me-engines.ts";
import { summaryChoiceRefusal } from "../messages/summary-use.ts";
export type Host = Record<string, any>;

/** The list the menu and the composer read carries the catalogue's picture
 * answer, the same one the turn uses when it accepts a photo model. */
function shareCatalogPictures(host: Host, instances: any[]) {
  if (typeof host.autoCatalogLookup !== "function") return instances;
  return withCatalogPictures(instances, (driverKind: string, modelId: string) => host.autoCatalogLookup(driverKind, modelId));
}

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

function refusedSet(host: Host, person: string | null, instanceId: string): ReadonlySet<string> {
  const refused = typeof host.refusedModelsFor === "function" ? host.refusedModelsFor(person, instanceId) : undefined;
  if (!refused) return new Set();
  return refused instanceof Set ? refused : new Set(refused);
}

/** The catalog one owner sees: visible rows, refused models removed, pi
 * model servers and local overlay models added. The viewer list and the
 * summary save check both start here. `piServers` is already loaded. */
export function effectiveOwnerCatalog<T extends { instanceId: string; driverKind?: string; models?: { default?: string; options?: ReadonlyArray<{ id: string }> }; displayName?: string; snapshot?: { authenticated?: boolean } }>(
  host: Host,
  person: string | null,
  described: readonly T[],
  piServers: readonly unknown[],
): T[] {
  const instances = visibleProviderInstances(host, person, withoutRefusedModels(described as never, (instanceId) => refusedSet(host, person, instanceId)));
  const withServers = (rows: T[]) => typeof host.overlayModelServers === "function" ? host.overlayModelServers(rows, piServers) : rows;
  const withLocal = (rows: T[]) => host.desktopLocalModels?.overlay ? host.desktopLocalModels.overlay(rows, person) : rows;
  if (host.IDENTITY?.kind !== "perspicax") return withLocal(withServers(instances));
  // #2024: pi lists the viewer's model servers with their thinking levels
  // #3085: pi offers only the providers the viewer's keys really pay for
  const offered = typeof host.orgOfferedEngines === "function" ? host.orgOfferedEngines(instances, person) : instances;
  const keyed = offered.map((instance: T) => instance.driverKind === "piAgent" && host.piKeyProviders
    ? { ...instance, models: filterPiCatalogByProviders(instance.models, host.piKeyProviders.forViewer(person, instance)) }
    : instance);
  const served = withLocal(withServers(keyed));
  // #4376: the name the person gave one of their accounts, wherever it shows to them
  // M-20261129-085: an engine's sign-in state is the person's own verdict
  const entries = person && host.myEngineAccess ? host.registry.entries() : [];
  return served.map((instance: T) => {
    const own = host.accountNames?.get(person, instance.instanceId);
    const entry = entries.find((candidate: { instanceId: string }) => candidate.instanceId === instance.instanceId);
    const authenticated = entry ? personSignInState(host.myEngineAccess(person, entry)) : undefined;
    const named = own ? { ...instance, displayName: own } : instance;
    return authenticated === undefined ? named : { ...named, snapshot: { ...named.snapshot, authenticated } };
  });
}

/** True when this engine can write a one-off summary. No writer lookup on
 * the host means the catalog row itself is the fact. */
function engineWritesSummary(host: Host, instance: { instanceId: string; enabled?: boolean; generateText?: unknown }): boolean {
  if (typeof host.registry?.get !== "function") return instance.enabled !== false;
  const live = host.registry.get(instance.instanceId) ?? instance;
  return live.enabled !== false && typeof live.generateText === "function";
}

type ViewerSource = { described: readonly unknown[]; piServers: readonly unknown[] };

/** The rows instancesForViewer describes: the viewer's own account catalog
 * (#4416) in the viewer's language, then that viewer's model servers. */
async function viewerDescribed(host: Host, person: string | null): Promise<ViewerSource> {
  const described = host.viewerAccountModels
    ? await host.viewerAccountModels(person, await host.describeInstances(person))
    : await host.describeInstances(person);
  const piViewer = host.IDENTITY.kind !== "perspicax" ? null : person;
  const piServers = await host.piModelServersForViewer(piViewer).catch(() => []);
  return { described, piServers };
}

function markedCatalog(host: Host, person: string | null, source: ViewerSource) {
  return effectiveOwnerCatalog(host, person, source.described, source.piServers).map((instance) => ({
    ...instance,
    canWrite: engineWritesSummary(host, instance),
  }));
}

async function viewerSource(host: Host, person: string | null, loaded?: ViewerSource): Promise<ViewerSource> {
  if (loaded) return loaded;
  if (typeof host.describeInstances === "function") return viewerDescribed(host, person);
  return {
    described: typeof host.registry?.instances === "function" ? host.registry.instances() : [],
    piServers: typeof host.piModelServersSync === "function" ? host.piModelServersSync(person) : [],
  };
}

/** Which models may write a summary for this viewer: every model of the
 * catalog this viewer sees, on an engine that can write, that the one
 * decision accepts (summaryChoiceRefusal: assigned to this workspace, not
 * refused by provider policy). The viewer list, the save and every run ask
 * this, including a model only the viewer's own account lists. `loaded` is
 * the catalog the list already read. */
export async function summaryWritersForViewer(host: Host, person: string | null, loaded?: ViewerSource): Promise<SummaryModel[]> {
  const offered = summaryCatalogWriters(markedCatalog(host, person, await viewerSource(host, person, loaded)));
  const allows = host.hostedModels && typeof host.hostedModels.allows === "function" ? (choice: SummaryModel) => host.hostedModels.allows(choice) === true : () => true;
  const policy = (instanceId: string) => {
    const live = typeof host.policyModelRefusal === "function" && typeof host.registry?.get === "function" ? host.registry.get(instanceId) : undefined;
    return live ? host.policyModelRefusal(live) || undefined : undefined;
  };
  return offered.filter((choice) => summaryChoiceRefusal({ choice, offered, assigned: allows(choice), policyRefusal: policy(choice.instanceId) }) === null);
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
  const loaded = await viewerDescribed(host, person);
  // The marks say the writer list model by model: an engine with one model
  // that may not write keeps its others (shared/summary-choice.ts).
  const writers = await summaryWritersForViewer(host, person, loaded);
  const catalog = shareCatalogPictures(host, markedCatalog(host, person, loaded).map((instance) => ({
    ...instance,
    ...summaryMarksOf(instance, writers),
  })));
  return withCliToolUpdates(host, catalog);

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
